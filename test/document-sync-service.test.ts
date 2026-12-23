import assert from 'node:assert/strict';
import test from 'node:test';
import type DocumentIndexDAO from '../src/dao/DocumentIndexDAO.ts';
import type DocumentsDAO from '../src/dao/DocumentsDAO.ts';
import type { Cursor, ProvisioningResult } from '../src/types.ts';
import User from '../src/models/User.ts';
import DocumentSyncService from '../src/services/DocumentSyncService.ts';
import type ProvisioningService from '../src/services/ProvisioningService.ts';
import { basePlanName } from '../src/utils/contract.ts';
import type Logger from '../src/utils/logger.ts';

function createDocument(id: string, ownerId: string, documentTypeName: string, createdAtMs: number) {
  return {
    id: { base58: () => id },
    ownerId: { base58: () => ownerId },
    documentTypeName,
    createdAt: BigInt(createdAtMs),
  };
}

function documentId(document: { id: { base58: () => string } }): string {
  return document.id.base58();
}

class InMemoryDocumentIndex {
  readonly rows = new Map<string, { type: string; createdAtMs: number; outcome: string }>();

  async add(document: ReturnType<typeof createDocument>, outcome: string): Promise<void> {
    this.rows.set(documentId(document), {
      type: document.documentTypeName,
      createdAtMs: Number(document.createdAt),
      outcome,
    });
  }

  async has(id: string): Promise<boolean> {
    return this.rows.has(id);
  }

  async lastCursor(documentType: string): Promise<Cursor | null> {
    let best: Cursor | null = null;
    for (const [id, row] of this.rows) {
      if (row.type !== documentType) continue;
      if (
        !best ||
        row.createdAtMs > best.createdAtMs ||
        (row.createdAtMs === best.createdAtMs && id > best.documentId)
      ) {
        best = { createdAtMs: row.createdAtMs, documentId: id };
      }
    }
    return best;
  }
}

class InMemoryDocumentSource {
  readonly pageSize = 2;
  readonly documents: ReturnType<typeof createDocument>[];
  readonly calls: Array<{ documentType: string; cursor: Cursor | null }> = [];

  constructor(documents: ReturnType<typeof createDocument>[]) {
    this.documents = documents;
  }

  async fetchPage(documentType: string, cursor: Cursor | null) {
    this.calls.push({ documentType, cursor });
    return this.documents
      .filter((document) => document.documentTypeName === documentType)
      .filter((document) => afterCursor(document, cursor))
      .slice(0, this.pageSize);
  }

  async resolveDocumentTypes(knownTypes: ReadonlySet<string>) {
    const queryable = [...new Set(this.documents.map((d) => d.documentTypeName))]
      .filter((type) => knownTypes.has(basePlanName(type)));
    return { queryable, unindexed: [], missing: [] };
  }
}

function afterCursor(document: ReturnType<typeof createDocument>, cursor: Cursor | null): boolean {
  if (!cursor) return true;
  return (
    Number(document.createdAt) > cursor.createdAtMs ||
    (Number(document.createdAt) === cursor.createdAtMs && documentId(document) > cursor.documentId)
  );
}

class RecordingProcessor {
  readonly processedIds: string[] = [];
  failOnId: string | null = null;
  actionById: Record<string, ProvisioningResult['action']> = {};
  private readonly ledger: InMemoryDocumentIndex;

  constructor(ledger: InMemoryDocumentIndex) {
    this.ledger = ledger;
  }

  async processDocument(document: ReturnType<typeof createDocument>): Promise<ProvisioningResult> {
    const id = documentId(document);
    if (id === this.failOnId) {
      throw new Error(`Failed to process ${id}`);
    }
    this.processedIds.push(id);
    const action = this.actionById[id] ?? 'created';
    await this.ledger.add(document, action);
    return { action, user: new User(1, `dash_${document.ownerId.base58()}`, new Date()) };
  }
}

function createLogger() {
  const errors: string[] = [];
  return {
    logger: { info(): void {}, error(message: string): void { errors.push(message); } } as unknown as Logger,
    errors,
  };
}

function createSync(
  documents: ReturnType<typeof createDocument>[],
  knownTypes: string[],
  detector: { detect(document: ReturnType<typeof createDocument>): Promise<void> } | null = null,
) {
  const source = new InMemoryDocumentSource(documents);
  const ledger = new InMemoryDocumentIndex();
  const processor = new RecordingProcessor(ledger);
  const { logger, errors } = createLogger();
  const sync = new DocumentSyncService(
    source as unknown as DocumentsDAO,
    processor as unknown as ProvisioningService,
    ledger as unknown as DocumentIndexDAO,
    new Set(knownTypes),
    logger,
    detector as never,
  );
  return { sync, source, ledger, processor, errors };
}

const DOCUMENTS = [
  createDocument('a', 'owner1', 'month1', 100),
  createDocument('b', 'owner2', 'month1', 100),
  createDocument('c', 'owner3', 'month1', 200),
];

test('syncs only pages after the ledger cursor and remembers progress', async () => {
  const { sync, source, processor, ledger } = createSync(DOCUMENTS, ['month1']);

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a', 'b', 'c']);
  assert.deepEqual(await ledger.lastCursor('month1'), { createdAtMs: 200, documentId: 'c' });

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a', 'b', 'c']);
  assert.equal(source.calls.at(-1)?.cursor?.documentId, 'c');
});

test('keeps cursor before a failed document so the next poll retries it', async () => {
  const { sync, processor, ledger, errors } = createSync(DOCUMENTS, ['month1']);
  processor.failOnId = 'b';

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a']);
  assert.deepEqual(await ledger.lastCursor('month1'), { createdAtMs: 100, documentId: 'a' });
  assert.equal(errors.length, 1);

  processor.failOnId = null;
  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a', 'b', 'c']);
  assert.deepEqual(await ledger.lastCursor('month1'), { createdAtMs: 200, documentId: 'c' });
});

test('a failing document type does not block other types', async () => {
  const documents = [
    createDocument('a', 'owner1', 'month1', 100),
    createDocument('b', 'owner2', 'month2', 100),
  ];
  const { sync, processor, ledger } = createSync(documents, ['month1', 'month2']);
  processor.failOnId = 'a';

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['b']);
  assert.equal(await ledger.lastCursor('month1'), null);
  assert.deepEqual(await ledger.lastCursor('month2'), { createdAtMs: 100, documentId: 'b' });
});

test('picks up new price versions on the next cycle without a restart', async () => {
  const { sync, source, processor, ledger } = createSync(
    [createDocument('a', 'owner1', 'month1', 100)],
    ['month1'],
  );

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a']);

  source.documents.push(createDocument('d', 'owner1', 'month1_v2', 300));
  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a', 'd']);
  assert.deepEqual(await ledger.lastCursor('month1_v2'), { createdAtMs: 300, documentId: 'd' });
});

test('a failing type resolution does not throw out of syncAll', async () => {
  const { sync, source, processor, errors } = createSync(DOCUMENTS, ['month1']);
  (source as { resolveDocumentTypes?: unknown }).resolveDocumentTypes = async () => {
    throw new Error('network down');
  };

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, []);
  assert.equal(errors.length, 1);
});

test('records every outcome in the ledger, not just granted purchases', async () => {
  const documents = [
    createDocument('a', 'owner1', 'month1', 100),
    createDocument('b', 'owner2', 'month1', 200),
    createDocument('c', 'owner3', 'month1', 300),
  ];
  const { sync, processor, ledger } = createSync(documents, ['month1']);
  processor.actionById = { b: 'invalid', c: 'refunded' };

  await sync.syncAll();
  assert.equal(await ledger.has('a'), true);
  assert.equal(await ledger.has('b'), true);
  assert.equal(await ledger.has('c'), true);
  assert.equal(ledger.rows.get('b')?.outcome, 'invalid');
  assert.equal(ledger.rows.get('c')?.outcome, 'refunded');
});

test('bounded replay stops at the recovery point and leaves the cursor there', async () => {
  const { sync, processor, ledger } = createSync(DOCUMENTS, ['month1']);

  await sync.syncAll(undefined, 150);
  assert.deepEqual(processor.processedIds, ['a', 'b']);
  assert.deepEqual(await ledger.lastCursor('month1'), { createdAtMs: 100, documentId: 'b' });
});

test('detects refunds for invalid and refunded documents only', async () => {
  const detected: string[] = [];
  const detector = { detect: async (d: { id: { base58: () => string } }) => { detected.push(d.id.base58()); } };
  const { sync, processor } = createSync(DOCUMENTS, ['month1'], detector);
  processor.actionById = { b: 'invalid', c: 'refunded' };

  await sync.syncAll();

  assert.deepEqual(detected, ['b', 'c']);
});
