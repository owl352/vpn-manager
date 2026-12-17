import assert from 'node:assert/strict';
import test from 'node:test';
import CursorsDAO from '../../src/dao/CursorsDAO.ts';
import { assertFreshInstance } from '../../src/dao/RecoveryDAO.ts';
import { setupTestDb } from '../utils/db.ts';

test('recovery accepts an empty database and refuses an existing instance', async () => {
  const knex = await setupTestDb();
  try {
    await assertFreshInstance(knex);

    const cursors = new CursorsDAO(knex);
    await cursors.set('month1', { createdAtMs: 100, documentId: 'doc1' });
    await assert.rejects(() => assertFreshInstance(knex), /fresh database/);
  } finally {
    await knex.destroy();
  }
});
