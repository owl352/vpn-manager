import assert from 'node:assert/strict';
import test from 'node:test';
import type { DashPlatformSDK } from 'dash-platform-sdk';
import {
  IdentifierWASM,
  PrivateKeyWASM,
  Purpose,
  type DocumentWASM,
  type IdentityPublicKeyWASM,
} from 'pshenmic-dpp';
import { REFUND_TRANSFER_FEE_CREDITS } from '../src/constants.ts';
import type DocumentsDAO from '../src/dao/DocumentsDAO.ts';
import RefundService from '../src/services/RefundService.ts';
import type Logger from '../src/utils/logger.ts';

const PRIVATE_KEY_WIF = 'cVt4o7BGAig1UXywgGSmARhxMdzP5qvQsxKkSsc1XEkw3tDTQFpy';

const document = {
  id: { base58: () => 'doc1' },
  ownerId: { base58: () => 'owner1', toString: () => 'owner1' },
  documentTypeName: 'month1',
} as unknown as DocumentWASM;

function createLogger() {
  const infos: string[] = [];
  const errors: string[] = [];
  return {
    infos,
    errors,
    logger: {
      info(message: string): void {
        infos.push(message);
      },
      error(message: string): void {
        errors.push(message);
      },
    } as unknown as Logger,
  };
}

function createService(
  actionFee: bigint,
  broadcastFails = false,
  journal: {
    get(documentId: string): Promise<string | null>;
    markSkipped(documentId: string): Promise<void>;
  } | null = null,
) {
  const calls: Array<{ type: string; params: Record<string, unknown> }> = [];
  let broadcasts = 0;
  let waits = 0;
  let signed = false;
  const transition = {
    sign(): void {
      signed = true;
    },
  };
  const sdk = {
    identities: {
      async getIdentityNonce(identityId: string) {
        assert.equal(identityId, 'owner-id');
        return 7n;
      },
      createStateTransition(type: string, params: Record<string, unknown>) {
        calls.push({ type, params });
        return transition;
      },
    },
    stateTransitions: {
      async broadcast() {
        broadcasts++;
        if (broadcastFails) {
          throw new Error('broadcast failed');
        }
      },
      async waitForStateTransitionResult() {
        waits++;
      },
    },
  } as unknown as DashPlatformSDK;
  const documents = {
    async getCreateActionFee() {
      return actionFee;
    },
  } as unknown as DocumentsDAO;
  const { logger, infos, errors } = createLogger();
  const signingKey = {
    keyId: 5,
    purposeNumber: Purpose.TRANSFER,
    purpose: 'TRANSFER',
  } as unknown as IdentityPublicKeyWASM;
  const service = new RefundService(
    sdk,
    'owner-id',
    PrivateKeyWASM.fromWIF(PRIVATE_KEY_WIF),
    signingKey,
    documents,
    logger,
    journal as never,
  );
  return {
    service,
    calls,
    infos,
    errors,
    broadcasts: () => broadcasts,
    waits: () => waits,
    signed: () => signed,
  };
}

test('refunds actionFee minus transfer fee to the document owner', async () => {
  const actionFee = 100_000_000n;
  const { service, calls, broadcasts, waits, signed } = createService(actionFee);

  const amount = await service.refund(document);

  assert.equal(amount, actionFee - REFUND_TRANSFER_FEE_CREDITS);
  assert.equal(broadcasts(), 1);
  assert.equal(waits(), 1);
  assert.equal(signed(), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.type, 'creditTransfer');
  assert.deepEqual(calls[0]?.params, {
    identityId: 'owner-id',
    amount,
    recipientId: document.ownerId,
    identityNonce: 8n,
  });
});

test('skips transfer when the refund amount is not positive', async () => {
  const { service, broadcasts, calls, infos, errors } = createService(1_000_000n);

  const amount = await service.refund(document);

  assert.equal(amount, 0n);
  assert.equal(broadcasts(), 0);
  assert.equal(calls.length, 0);
  assert.equal(infos.length, 0);
  assert.equal(errors.length, 1);
});

test('skips transfer when the refund amount is below the network minimum', async () => {
  const skipped: string[] = [];
  const journal = {
    async get() {
      return null;
    },
    async markSkipped(documentId: string) {
      skipped.push(documentId);
    },
  };
  const { service, broadcasts, calls, infos, errors } = createService(
    REFUND_TRANSFER_FEE_CREDITS + 69_060n,
    false,
    journal,
  );

  const amount = await service.refund(document);

  assert.equal(amount, 0n);
  assert.equal(broadcasts(), 0);
  assert.equal(calls.length, 0);
  assert.equal(infos.length, 0);
  assert.equal(errors.length, 1);
  assert.deepEqual(skipped, ['doc1']);
});

class InMemoryRefundJournal {
  readonly rows = new Map<string, { status: string; ownerId?: string; amount?: bigint }>();

  async get(documentId: string): Promise<string | null> {
    return this.rows.get(documentId)?.status ?? null;
  }
  async markPending(documentId: string): Promise<void> {
    this.setStatus(documentId, 'pending');
  }
  async markDone(documentId: string): Promise<void> {
    this.setStatus(documentId, 'done');
  }
  async markSkipped(documentId: string): Promise<void> {
    this.setStatus(documentId, 'skipped');
  }
  async markReview(documentId: string, ownerId: string, amount: bigint): Promise<void> {
    this.rows.set(documentId, { status: 'review', ownerId, amount });
  }
  async getReview(documentId: string) {
    const row = this.rows.get(documentId);
    return row?.status === 'review' && row.ownerId !== undefined && row.amount !== undefined
      ? { documentId, ownerId: row.ownerId, amount: row.amount }
      : null;
  }
  async listReviews() {
    return [...this.rows.entries()]
      .filter(([, row]) => row.status === 'review')
      .map(([documentId, row]) => ({
        documentId,
        ownerId: row.ownerId ?? '',
        amount: row.amount ?? 0n,
      }));
  }
  private setStatus(documentId: string, status: string): void {
    this.rows.set(documentId, { ...this.rows.get(documentId), status });
  }
}

const MODERATION_OWNER_ID = 'BiUpAWPxPC6QGBTcPt8xjqRJMw77zHmf8upE8jc71Gdz';

const backlogDocument = {
  id: { base58: () => 'backlog1' },
  ownerId: { base58: () => MODERATION_OWNER_ID },
  documentTypeName: 'month1',
  createdAt: 1_000n,
} as unknown as DocumentWASM;

function createModerationService(cutoff: number | null, actionFee = 100_000_000n, trustCutoff: number | null = null) {
  const journal = new InMemoryRefundJournal();
  const calls: Array<{ type: string; params: Record<string, unknown> }> = [];
  let broadcasts = 0;
  const transition = { sign(): void {} };
  const sdk = {
    identities: {
      async getIdentityNonce() {
        return 7n;
      },
      createStateTransition(type: string, params: Record<string, unknown>) {
        calls.push({ type, params });
        return transition;
      },
    },
    stateTransitions: {
      async broadcast() {
        broadcasts++;
      },
      async waitForStateTransitionResult() {},
    },
  } as unknown as DashPlatformSDK;
  const documents = {
    async getCreateActionFee() {
      return actionFee;
    },
  } as unknown as DocumentsDAO;
  const { logger } = createLogger();
  const signingKey = {
    keyId: 5,
    purposeNumber: Purpose.TRANSFER,
    purpose: 'TRANSFER',
  } as unknown as IdentityPublicKeyWASM;
  const service = new RefundService(
    sdk,
    'owner-id',
    PrivateKeyWASM.fromWIF(PRIVATE_KEY_WIF),
    signingKey,
    documents,
    logger,
    journal as never,
    cutoff,
    trustCutoff,
  );
  return { service, journal, calls, broadcasts: () => broadcasts };
}

test('holds a backlog refund for moderation instead of broadcasting', async () => {
  const { service, journal, broadcasts } = createModerationService(2_000);

  const amount = await service.refund(backlogDocument);

  assert.equal(amount, 0n);
  assert.equal(broadcasts(), 0);
  assert.equal(await journal.get('backlog1'), 'review');
  const review = await journal.getReview('backlog1');
  assert.ok(review);
  assert.equal(review.ownerId, MODERATION_OWNER_ID);
  assert.equal(review.amount, 100_000_000n - REFUND_TRANSFER_FEE_CREDITS);
});

test('auto-refunds documents created after the moderation cutoff', async () => {
  const { service, journal, broadcasts } = createModerationService(500);

  const amount = await service.refund(backlogDocument);

  assert.equal(amount, 100_000_000n - REFUND_TRANSFER_FEE_CREDITS);
  assert.equal(broadcasts(), 1);
  assert.equal(await journal.get('backlog1'), 'done');
});

test('re-processing a held refund neither broadcasts nor re-holds it', async () => {
  const { service, journal, broadcasts } = createModerationService(2_000);
  await service.refund(backlogDocument);

  const amount = await service.refund(backlogDocument);

  assert.equal(amount, 0n);
  assert.equal(broadcasts(), 0);
  assert.equal(await journal.get('backlog1'), 'review');
});

test('approveReview broadcasts the held refund and marks it done', async () => {
  const { service, journal, calls, broadcasts } = createModerationService(2_000);
  await service.refund(backlogDocument);

  const amount = await service.approveReview('backlog1');

  assert.equal(amount, 100_000_000n - REFUND_TRANSFER_FEE_CREDITS);
  assert.equal(broadcasts(), 1);
  assert.equal(await journal.get('backlog1'), 'done');
  assert.equal(calls.length, 1);
  assert.equal((calls[0]?.params.recipientId as IdentifierWASM).base58(), MODERATION_OWNER_ID);
});

test('rejectReview marks the held refund skipped and never pays it', async () => {
  const { service, journal, broadcasts } = createModerationService(2_000);
  await service.refund(backlogDocument);

  await service.rejectReview('backlog1');

  assert.equal(await journal.get('backlog1'), 'skipped');
  const amount = await service.refund(backlogDocument);
  assert.equal(amount, 0n);
  assert.equal(broadcasts(), 0);
});

test('approveReview rejects a document that is not held', async () => {
  const { service } = createModerationService(2_000);
  await assert.rejects(() => service.approveReview('missing'), /No refund held/);
});

test('trusts pre-T refunds as already paid without broadcasting', async () => {
  const { service, journal, broadcasts } = createModerationService(null, 100_000_000n, 2_000);

  const amount = await service.refund(backlogDocument);

  assert.equal(amount, 0n);
  assert.equal(broadcasts(), 0);
  assert.equal(await journal.get('backlog1'), 'done');
});

test('trust cutoff takes precedence over moderation', async () => {
  const { service, journal, broadcasts } = createModerationService(2_000, 100_000_000n, 2_000);

  await service.refund(backlogDocument);

  assert.equal(broadcasts(), 0);
  assert.equal(await journal.get('backlog1'), 'done');
  assert.equal(await journal.getReview('backlog1'), null);
});

test('auto-refunds documents created after the trust cutoff', async () => {
  const { service, journal, broadcasts } = createModerationService(null, 100_000_000n, 500);

  const amount = await service.refund(backlogDocument);

  assert.equal(amount, 100_000_000n - REFUND_TRANSFER_FEE_CREDITS);
  assert.equal(broadcasts(), 1);
  assert.equal(await journal.get('backlog1'), 'done');
});
