import assert from 'node:assert/strict';
import test from 'node:test';
import type DocumentIndexDAO from '../src/dao/DocumentIndexDAO.ts';
import type UsersDAO from '../src/dao/UsersDAO.ts';
import User from '../src/models/User.ts';
import ProvisioningService from '../src/services/ProvisioningService.ts';
import type SubscriptionKeyService from '../src/services/SubscriptionKeyService.ts';
import { buildRemnawaveUsername } from '../src/utils/buildRemnawaveUsername.ts';

function createDocument(
  id: string,
  ownerId: string,
  documentTypeName: string,
  createdAtMs: number,
) {
  return {
    id: { base58: () => id },
    ownerId: { base58: () => ownerId },
    documentTypeName,
    createdAt: BigInt(createdAtMs),
  };
}

interface StoredUser {
  user: User;
  shortUuid: string | undefined;
}

class InMemoryUsersDAO {
  readonly users = new Map<number, StoredUser>();
  private nextId = 1;

  async findByUsername(username: string): Promise<User | null> {
    for (const record of this.users.values()) {
      if (record.user.username === username) {
        return record.user;
      }
    }
    return null;
  }

  async count(): Promise<number> {
    return this.users.size;
  }

  async create(
    username: string,
    expireAt: Date,
    _squadUuid: string | null,
    shortUuid: string,
  ): Promise<User> {
    const user = new User(this.nextId++, username, expireAt);
    this.users.set(user.id, { user, shortUuid });
    return user;
  }

  async updateExpiry(userId: number, expireAt: Date): Promise<User> {
    const record = this.users.get(userId);
    assert.ok(record);
    const user = new User(userId, record.user.username, expireAt);
    record.user = user;
    return user;
  }
}

class InMemoryLedger {
  readonly outcomes = new Map<string, string>();

  async has(documentId: string): Promise<boolean> {
    return this.outcomes.has(documentId);
  }

  async add(document: { id: { base58: () => string } }, outcome: string): Promise<void> {
    this.outcomes.set(document.id.base58(), outcome);
  }
}

const NOW = 1_800_000_000_000;
const DAY_MS = 86_400_000;

class StubSubscriptionKeys {
  readonly calls: string[] = [];
  failOnId: string | null = null;

  async deriveShortUuid(document: { id: { base58: () => string } }): Promise<string> {
    const id = document.id.base58();
    this.calls.push(id);
    if (id === this.failOnId) {
      throw new Error(`invalid document ${id}`);
    }
    return `derived-${id}`;
  }
}

function createService(
  repository = new InMemoryUsersDAO(),
  maxUsers = 0,
  refunds: { refund(document: ReturnType<typeof createDocument>): Promise<bigint> } | null = null,
) {
  const subscriptionKeys = new StubSubscriptionKeys();
  const ledger = new InMemoryLedger();
  const service = new ProvisioningService(
    repository as unknown as UsersDAO,
    'squad-uuid',
    subscriptionKeys as unknown as SubscriptionKeyService,
    ledger as unknown as DocumentIndexDAO,
    () => NOW,
    maxUsers,
    refunds as never,
  );
  return { service, repository, subscriptionKeys, ledger };
}

test('username is deterministic and valid for Remnawave', () => {
  const document = createDocument('doc1', 'owner1', 'month1', NOW);
  const username = buildRemnawaveUsername(document as never);
  assert.equal(username, buildRemnawaveUsername(document as never));
  assert.match(username, /^[a-zA-Z0-9_-]{3,36}$/);
});

test('creates a subscription with plan duration', async () => {
  const { service, repository } = createService();
  const result = await service.processDocument(createDocument('doc1', 'owner1', 'month2', NOW));

  assert.equal(result.action, 'created');
  const record = repository.users.get(result.user?.id ?? 0);
  assert.ok(record);
  assert.equal(record.user.expireAt.getTime(), NOW + 60 * DAY_MS);
});

test('versioned price types provision the same plan duration', async () => {
  const { service, repository } = createService();
  const result = await service.processDocument(createDocument('doc1', 'owner1', 'month1_v2', NOW));

  assert.equal(result.action, 'created');
  const record = repository.users.get(result.user?.id ?? 0);
  assert.ok(record);
  assert.equal(record.user.expireAt.getTime(), NOW + 30 * DAY_MS);
});

test('ignores duplicate document and does not extend expiry twice', async () => {
  const { service, repository } = createService();
  const document = createDocument('doc1', 'owner1', 'month1', NOW);
  const created = await service.processDocument(document);
  const expiry = created.user?.expireAt.getTime();

  const duplicate = await service.processDocument(document);
  assert.equal(duplicate.action, 'duplicate');
  const record = repository.users.get(created.user?.id ?? 0);
  assert.ok(record);
  assert.equal(record.user.expireAt.getTime(), expiry);
});

test('renews existing subscription from its current expiry', async () => {
  const { service, repository } = createService();
  const first = await service.processDocument(createDocument('doc1', 'owner1', 'trialWeek', NOW));
  assert.ok(first.user);

  const renewed = await service.processDocument(createDocument('doc2', 'owner1', 'month1', NOW + DAY_MS));
  assert.equal(renewed.action, 'renewed');
  assert.equal(renewed.user?.id, first.user.id);

  const record = repository.users.get(first.user.id);
  assert.ok(record);
  assert.equal(record.user.expireAt.getTime(), NOW + (7 + 30) * DAY_MS);
});

test('derives shortUuid on subscription creation', async () => {
  const { service, repository, subscriptionKeys } = createService();
  const result = await service.processDocument(createDocument('doc-keyed', 'owner1', 'month2', NOW));

  assert.equal(result.action, 'created');
  const record = repository.users.get(result.user?.id ?? 0);
  assert.ok(record);
  assert.deepEqual(subscriptionKeys.calls, ['doc-keyed']);
  assert.equal(record.shortUuid, 'derived-doc-keyed');
});

test('extends an active subscription by the purchased plan period on another slot', async () => {
  let now = NOW;
  const repository = new InMemoryUsersDAO();
  const subscriptionKeys = new StubSubscriptionKeys();
  const ledger = new InMemoryLedger();
  const service = new ProvisioningService(
    repository as unknown as UsersDAO,
    'squad-uuid',
    subscriptionKeys as unknown as SubscriptionKeyService,
    ledger as unknown as DocumentIndexDAO,
    () => now,
  );

  const first = await service.processDocument(createDocument('slot1', 'owner1', 'month1', NOW));
  assert.ok(first.user);
  assert.equal(first.user.expireAt.getTime(), NOW + 30 * DAY_MS);

  now = NOW + 10 * DAY_MS;
  const second = await service.processDocument(createDocument('slot2', 'owner1', 'month2', now));

  assert.equal(second.action, 'renewed');
  assert.equal(second.user?.id, first.user.id);
  assert.equal(second.user?.expireAt.getTime(), NOW + (30 + 60) * DAY_MS);
  assert.deepEqual(subscriptionKeys.calls, ['slot1', 'slot2']);
  assert.equal(repository.users.get(first.user.id)?.shortUuid, 'derived-slot1');
});

test('does not change shortUuid on renewal', async () => {
  const { service, repository, subscriptionKeys } = createService();
  const first = await service.processDocument(createDocument('doc-keyed-1', 'owner1', 'month1', NOW));
  assert.ok(first.user);

  const renewed = await service.processDocument(createDocument('doc-keyed-2', 'owner1', 'month2', NOW + DAY_MS));
  assert.equal(renewed.action, 'renewed');
  const record = repository.users.get(first.user.id);
  assert.ok(record);
  assert.deepEqual(subscriptionKeys.calls, ['doc-keyed-1', 'doc-keyed-2']);
  assert.equal(record.shortUuid, 'derived-doc-keyed-1');
});

test('ignores unknown document types', async () => {
  const { service, repository } = createService();
  const result = await service.processDocument(createDocument('answer1', 'owner1', 'answer', NOW));
  assert.equal(result.action, 'ignored');
  assert.equal(result.user, null);
  assert.equal(repository.users.size, 0);
});

test('refunds a new user when the user limit is full', async () => {
  const refunded: string[] = [];
  const refunds = {
    async refund(document: ReturnType<typeof createDocument>) {
      refunded.push(document.id.base58());
      return 1n;
    },
  };
  const { service, repository } = createService(new InMemoryUsersDAO(), 1, refunds);

  const first = await service.processDocument(createDocument('doc1', 'owner1', 'month1', NOW));
  assert.equal(first.action, 'created');

  const second = await service.processDocument(createDocument('doc2', 'owner2', 'month1', NOW));
  assert.equal(second.action, 'refunded');
  assert.equal(second.user, null);
  assert.equal(repository.users.size, 1);
  assert.deepEqual(refunded, ['doc2']);
});

test('renews an existing user even when the user limit is full', async () => {
  const refunds = {
    async refund() {
      throw new Error('must not refund existing user');
    },
  };
  const { service } = createService(new InMemoryUsersDAO(), 1, refunds);
  await service.processDocument(createDocument('doc1', 'owner1', 'month1', NOW));

  const renewed = await service.processDocument(createDocument('doc2', 'owner1', 'month2', NOW + DAY_MS));
  assert.equal(renewed.action, 'renewed');
});

test('refunds an invalid document and does not create a user', async () => {
  const refunded: string[] = [];
  const refunds = {
    async refund(document: ReturnType<typeof createDocument>) {
      refunded.push(document.id.base58());
      return 1n;
    },
  };
  const { service, repository, subscriptionKeys } = createService(new InMemoryUsersDAO(), 0, refunds);
  subscriptionKeys.failOnId = 'bad-doc';

  const result = await service.processDocument(createDocument('bad-doc', 'owner1', 'month1', NOW));
  assert.equal(result.action, 'invalid');
  assert.equal(result.user, null);
  assert.match(result.reason ?? '', /invalid document bad-doc/);
  assert.deepEqual(refunded, ['bad-doc']);
  assert.equal(repository.users.size, 0);
});

test('skips an invalid document without a refund service instead of throwing', async () => {
  const { service, repository, subscriptionKeys } = createService();
  subscriptionKeys.failOnId = 'bad-doc';

  const result = await service.processDocument(createDocument('bad-doc', 'owner1', 'month1', NOW));
  assert.equal(result.action, 'invalid');
  assert.equal(result.user, null);
  assert.equal(repository.users.size, 0);
});

test('processes valid documents after an invalid one', async () => {
  const { service, repository, subscriptionKeys } = createService();
  subscriptionKeys.failOnId = 'bad-doc';

  const invalid = await service.processDocument(createDocument('bad-doc', 'owner1', 'month1', NOW));
  assert.equal(invalid.action, 'invalid');

  const valid = await service.processDocument(createDocument('good-doc', 'owner2', 'month1', NOW + 1));
  assert.equal(valid.action, 'created');
  assert.equal(repository.users.size, 1);
});

test('refunds an invalid document from an existing user without extending the subscription', async () => {
  const refunded: string[] = [];
  const refunds = {
    async refund(document: ReturnType<typeof createDocument>) {
      refunded.push(document.id.base58());
      return 1n;
    },
  };
  const { service, repository, subscriptionKeys } = createService(new InMemoryUsersDAO(), 0, refunds);
  const first = await service.processDocument(createDocument('doc1', 'owner1', 'trialWeek', NOW));
  assert.ok(first.user);
  const expiry = first.user.expireAt.getTime();
  subscriptionKeys.failOnId = 'bad-doc';

  const result = await service.processDocument(createDocument('bad-doc', 'owner1', 'month1', NOW + DAY_MS));
  assert.equal(result.action, 'invalid');
  assert.deepEqual(refunded, ['bad-doc']);
  const record = repository.users.get(first.user.id);
  assert.ok(record);
  assert.equal(record.user.expireAt.getTime(), expiry);
});

test('full replay neither extends subscriptions nor re-derives keys', async () => {
  const { service, repository, subscriptionKeys } = createService();
  const doc1 = createDocument('doc1', 'owner1', 'trialWeek', NOW);
  const doc2 = createDocument('doc2', 'owner1', 'month1', NOW + DAY_MS);
  await service.processDocument(doc1);
  const renewed = await service.processDocument(doc2);
  const expiry = renewed.user?.expireAt.getTime();
  subscriptionKeys.calls.length = 0;

  assert.equal((await service.processDocument(doc1)).action, 'duplicate');
  assert.equal((await service.processDocument(doc2)).action, 'duplicate');
  assert.deepEqual(subscriptionKeys.calls, []);
  const record = repository.users.get(renewed.user?.id ?? 0);
  assert.ok(record);
  assert.equal(record.user.expireAt.getTime(), expiry);
});

test('replayed document whose key no longer derives is skipped, not refunded', async () => {
  const refunded: string[] = [];
  const refunds = {
    async refund(document: ReturnType<typeof createDocument>) {
      refunded.push(document.id.base58());
      return 1n;
    },
  };
  const { service, subscriptionKeys } = createService(new InMemoryUsersDAO(), 0, refunds);
  const document = createDocument('doc1', 'owner1', 'month1', NOW);
  await service.processDocument(document);
  subscriptionKeys.failOnId = 'doc1';

  const replay = await service.processDocument(document);
  assert.equal(replay.action, 'duplicate');
  assert.deepEqual(refunded, []);
});

test('re-processing a recorded invalid document does not refund twice', async () => {
  const refunded: string[] = [];
  const refunds = {
    async refund(document: ReturnType<typeof createDocument>) {
      refunded.push(document.id.base58());
      return 1n;
    },
  };
  const { service, subscriptionKeys } = createService(new InMemoryUsersDAO(), 0, refunds);
  subscriptionKeys.failOnId = 'bad-doc';
  const document = createDocument('bad-doc', 'owner1', 'month1', NOW);

  assert.equal((await service.processDocument(document)).action, 'invalid');
  assert.equal((await service.processDocument(document)).action, 'duplicate');
  assert.deepEqual(refunded, ['bad-doc']);
});

test('recovery replay rebuilds expiry deterministically from createdAt, not the recovery moment', async () => {
  const repository = new InMemoryUsersDAO();
  const subscriptionKeys = new StubSubscriptionKeys();
  const ledger = new InMemoryLedger();
  const service = new ProvisioningService(
    repository as unknown as UsersDAO,
    'squad-uuid',
    subscriptionKeys as unknown as SubscriptionKeyService,
    ledger as unknown as DocumentIndexDAO,
    () => 0,
  );

  await service.processDocument(createDocument('doc1', 'owner1', 'month1', NOW));
  await service.processDocument(createDocument('doc2', 'owner1', 'month1', NOW + 30 * DAY_MS));
  const result = await service.processDocument(createDocument('doc3', 'owner1', 'trialWeek', NOW + 30 * DAY_MS));

  assert.equal(result.user?.expireAt.getTime(), NOW + 67 * DAY_MS);
});
