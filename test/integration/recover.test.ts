import assert from 'node:assert/strict';
import test from 'node:test';
import type { DocumentWASM } from 'pshenmic-dpp';
import DocumentIndexDAO from '../../src/dao/DocumentIndexDAO.ts';
import { assertFreshInstance } from '../../src/dao/RecoveryDAO.ts';
import { setupTestDb } from '../utils/db.ts';

const document = {
  id: { base58: () => 'doc1' },
  ownerId: { base58: () => 'owner1' },
  documentTypeName: 'month1',
  createdAt: BigInt(100),
} as unknown as DocumentWASM;

test('recovery accepts an empty ledger and refuses an existing instance', async () => {
  const knex = await setupTestDb();
  try {
    await assertFreshInstance(knex);

    await new DocumentIndexDAO(knex).add(document, 'created');
    await assert.rejects(() => assertFreshInstance(knex), /fresh database/);
  } finally {
    await knex.destroy();
  }
});
