import assert from 'node:assert/strict';
import test from 'node:test';
import type { DocumentWASM } from 'pshenmic-dpp';
import DocumentIndexDAO from '../../src/dao/DocumentIndexDAO.ts';
import { setupTestDb } from '../utils/db.ts';

const document = {
  id: { base58: () => 'doc1' },
  ownerId: { base58: () => 'owner1' },
  documentTypeName: 'month1',
  createdAt: BigInt(1_800_000_000_000),
} as unknown as DocumentWASM;

test('indexes documents idempotently across replays', async () => {
  const knex = await setupTestDb();
  try {
    const dao = new DocumentIndexDAO(knex);

    await dao.add(document);
    await dao.add(document);

    const rows = await knex('documents').select('*');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].document_id, 'doc1');
    assert.equal(rows[0].owner_id, 'owner1');
    assert.equal(rows[0].document_type, 'month1');
    assert.equal(Number(rows[0].created_at_ms), 1_800_000_000_000);
  } finally {
    await knex.destroy();
  }
});
