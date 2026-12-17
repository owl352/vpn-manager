import assert from 'node:assert/strict';
import test from 'node:test';
import type CursorsDAO from '../src/dao/CursorsDAO.ts';
import type DocumentIndexDAO from '../src/dao/DocumentIndexDAO.ts';
import type DocumentsDAO from '../src/dao/DocumentsDAO.ts';
import type { Cursor, ProvisioningResult } from '../src/types.ts';
import User from '../src/models/User.ts';
import DocumentSyncService from '../src/services/DocumentSyncService.ts';
import type ProvisioningService from '../src/services/ProvisioningService.ts';
import { basePlanName } from '../src/utils/contract.ts';
import type Logger from '../src/utils/logger.ts';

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

function documentId(document: { id: { base58: () => string } }): string {
  return document.id.base58();
}

class InMemoryCursorsDAO {
  readonly cursors = new Map<string, Cursor>();
  saves = 0;

  async get(documentType: string): Promise<Cursor | null> {
    return this.cursors.get(documentType) ?? null;
  }

  async set(documentType: string, cursor: Cursor): Promise<void> {
    this.cursors.set(documentType, { createdAtMs: cursor.createdAtMs, documentId: cursor.documentId });
    this.saves++;
  }
}

class InMemoryDocumentIndex {
  readonly added: string[] = [];
  failOnId: string | null = null;

  async add(document: { id: { base58: () => string } }): Promise<void> {
    const id = documentId(document);
    if (id === this.failOnId) {
      throw new Error(`index write failed for ${id}`);
    }
    this.added.push(id);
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
      .slice(0, this.pageSize)
      .map((document) => document);
  }

  async resolveDocumentTypes(knownTypes: ReadonlySet<string>) {
    const queryable = [...new Set(this.documents.map((document) => document.documentTypeName))]
      .filter((type) => knownTypes.has(basePlanName(type)));
    return { queryable, unindexed: [], missing: [] };
  }
}

function afterCursor(
  document: ReturnType<typeof createDocument>,
  cursor: Cursor | null,
): boolean {
  if (!cursor) {
    return true;
  }
  return (
    Number(document.createdAt) > cursor.createdAtMs ||
    (Number(document.createdAt) === cursor.createdAtMs &&
      documentId(document) > cursor.documentId)
  );
}

class RecordingProcessor {
  readonly processedIds: string[] = [];
  failOnId: string | null = null;
  actionById: Record<string, ProvisioningResult['action']> = {};

  async processDocument(document: ReturnType<typeof createDocument>): Promise<ProvisioningResult> {
    const id = documentId(document);
    if (id === this.failOnId) {
      throw new Error(`Failed to process ${id}`);
    }
    this.processedIds.push(id);
    return {
      action: this.actionById[id] ?? 'created',
      user: new User(1, `dash_${document.ownerId.base58()}`, new Date(), {
        createdAtMs: Number(document.createdAt),
        documentId: id,
      }),
    };
  }
}

function createLogger() {
  const errors: string[] = [];
  return {
    logger: {
      info(): void {},
      error(message: string): void {
        errors.push(message);
      },
    } as unknown as Logger,
    errors,
  };
}

const DOCUMENTS: ReturnType<typeof createDocument>[] = [
  createDocument('a', 'owner1', 'month1', 100),
  createDocument('b', 'owner2', 'month1', 100),
  createDocument('c', 'owner3', 'month1', 200),
];

test('syncs only pages after the saved cursor and remembers progress', async () => {
  const source = new InMemoryDocumentSource(DOCUMENTS);
  const processor = new RecordingProcessor();
  const cursors = new InMemoryCursorsDAO();
  const index = new InMemoryDocumentIndex();
  const { logger } = createLogger();
  const sync = new DocumentSyncService(
    source as unknown as DocumentsDAO,
    processor as unknown as ProvisioningService,
    cursors as unknown as CursorsDAO,
    index as unknown as DocumentIndexDAO,
    new Set(['month1']),
    logger,
  );

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a', 'b', 'c']);
  assert.deepEqual(cursors.cursors.get('month1'), { createdAtMs: 200, documentId: 'c' });
  assert.equal(cursors.saves, 3);

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a', 'b', 'c']);
  assert.equal(source.calls.at(-1)?.cursor?.documentId, 'c');
});

test('keeps cursor before a failed document so the next poll retries it', async () => {
  const source = new InMemoryDocumentSource(DOCUMENTS);
  const processor = new RecordingProcessor();
  processor.failOnId = 'b';
  const cursors = new InMemoryCursorsDAO();
  const index = new InMemoryDocumentIndex();
  const { logger, errors } = createLogger();
  const sync = new DocumentSyncService(
    source as unknown as DocumentsDAO,
    processor as unknown as ProvisioningService,
    cursors as unknown as CursorsDAO,
    index as unknown as DocumentIndexDAO,
    new Set(['month1']),
    logger,
  );

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a']);
  assert.deepEqual(cursors.cursors.get('month1'), { createdAtMs: 100, documentId: 'a' });
  assert.equal(errors.length, 1);

  processor.failOnId = null;
  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a', 'b', 'c']);
  assert.deepEqual(cursors.cursors.get('month1'), { createdAtMs: 200, documentId: 'c' });
});

test('a failing document type does not block other types', async () => {
  const documents: ReturnType<typeof createDocument>[] = [
    createDocument('a', 'owner1', 'month1', 100),
    createDocument('b', 'owner2', 'month2', 100),
  ];
  const source = new InMemoryDocumentSource(documents);
  const processor = new RecordingProcessor();
  processor.failOnId = 'a';
  const cursors = new InMemoryCursorsDAO();
  const index = new InMemoryDocumentIndex();
  const { logger } = createLogger();
  const sync = new DocumentSyncService(
    source as unknown as DocumentsDAO,
    processor as unknown as ProvisioningService,
    cursors as unknown as CursorsDAO,
    index as unknown as DocumentIndexDAO,
    new Set(['month1', 'month2']),
    logger,
  );

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['b']);
  assert.equal(cursors.cursors.get('month1'), undefined);
  assert.deepEqual(cursors.cursors.get('month2'), { createdAtMs: 100, documentId: 'b' });
});

test('picks up new price versions on the next cycle without a restart', async () => {
  const source = new InMemoryDocumentSource([createDocument('a', 'owner1', 'month1', 100)]);
  const processor = new RecordingProcessor();
  const cursors = new InMemoryCursorsDAO();
  const index = new InMemoryDocumentIndex();
  const { logger } = createLogger();
  const sync = new DocumentSyncService(
    source as unknown as DocumentsDAO,
    processor as unknown as ProvisioningService,
    cursors as unknown as CursorsDAO,
    index as unknown as DocumentIndexDAO,
    new Set(['month1']),
    logger,
  );

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a']);

  // Contract update added month1_v2; a document lands under the new price.
  source.documents.push(createDocument('d', 'owner1', 'month1_v2', 300));
  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a', 'd']);
  assert.deepEqual(cursors.cursors.get('month1_v2'), { createdAtMs: 300, documentId: 'd' });
});

test('a failing type resolution does not throw out of syncAll', async () => {
  const source = new InMemoryDocumentSource(DOCUMENTS);
  (source as { resolveDocumentTypes?: unknown }).resolveDocumentTypes = async () => {
    throw new Error('network down');
  };
  const processor = new RecordingProcessor();
  const cursors = new InMemoryCursorsDAO();
  const index = new InMemoryDocumentIndex();
  const { logger, errors } = createLogger();
  const sync = new DocumentSyncService(
    source as unknown as DocumentsDAO,
    processor as unknown as ProvisioningService,
    cursors as unknown as CursorsDAO,
    index as unknown as DocumentIndexDAO,
    new Set(['month1']),
    logger,
  );

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, []);
  assert.equal(errors.length, 1);
});

test('indexes only documents that granted service', async () => {
  const documents: ReturnType<typeof createDocument>[] = [
    createDocument('a', 'owner1', 'month1', 100),
    createDocument('b', 'owner2', 'month1', 200),
    createDocument('c', 'owner3', 'month1', 300),
    createDocument('d', 'owner4', 'month1', 400),
  ];
  const source = new InMemoryDocumentSource(documents);
  const processor = new RecordingProcessor();
  processor.actionById = { b: 'duplicate', c: 'invalid', d: 'refunded' };
  const cursors = new InMemoryCursorsDAO();
  const index = new InMemoryDocumentIndex();
  const { logger } = createLogger();
  const sync = new DocumentSyncService(
    source as unknown as DocumentsDAO,
    processor as unknown as ProvisioningService,
    cursors as unknown as CursorsDAO,
    index as unknown as DocumentIndexDAO,
    new Set(['month1']),
    logger,
  );

  await sync.syncAll();
  assert.deepEqual(index.added, ['a', 'b']);
});

test('a failed index write keeps the cursor before the document', async () => {
  const source = new InMemoryDocumentSource(DOCUMENTS);
  const processor = new RecordingProcessor();
  const cursors = new InMemoryCursorsDAO();
  const index = new InMemoryDocumentIndex();
  index.failOnId = 'a';
  const { logger, errors } = createLogger();
  const sync = new DocumentSyncService(
    source as unknown as DocumentsDAO,
    processor as unknown as ProvisioningService,
    cursors as unknown as CursorsDAO,
    index as unknown as DocumentIndexDAO,
    new Set(['month1']),
    logger,
  );

  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a']);
  assert.equal(cursors.cursors.get('month1'), undefined);
  assert.deepEqual(index.added, []);
  assert.equal(errors.length, 1);

  index.failOnId = null;
  await sync.syncAll();
  assert.deepEqual(processor.processedIds, ['a', 'a', 'b', 'c']);
  assert.deepEqual(index.added, ['a', 'b', 'c']);
  assert.deepEqual(cursors.cursors.get('month1'), { createdAtMs: 200, documentId: 'c' });
});

test('bounded replay stops at the recovery point and leaves the cursor there', async () => {
  const source = new InMemoryDocumentSource(DOCUMENTS);
  const processor = new RecordingProcessor();
  const cursors = new InMemoryCursorsDAO();
  const index = new InMemoryDocumentIndex();
  const { logger } = createLogger();
  const sync = new DocumentSyncService(
    source as unknown as DocumentsDAO,
    processor as unknown as ProvisioningService,
    cursors as unknown as CursorsDAO,
    index as unknown as DocumentIndexDAO,
    new Set(['month1']),
    logger,
  );

  await sync.syncAll(undefined, 150);
  assert.deepEqual(processor.processedIds, ['a', 'b']);
  assert.deepEqual(cursors.cursors.get('month1'), { createdAtMs: 100, documentId: 'b' });
  assert.deepEqual(index.added, ['a', 'b']);
});
