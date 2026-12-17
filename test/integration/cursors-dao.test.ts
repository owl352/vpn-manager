import assert from 'node:assert/strict';
import test from 'node:test';
import CursorsDAO from '../../src/dao/CursorsDAO.ts';
import { getKnex } from '../../src/utils/db.ts';
import { setupTestDb } from '../utils/db.ts';

test('persists cursors per document type in the database', async () => {
  const knex = await setupTestDb();
  try {
    const dao = new CursorsDAO(knex);

    assert.equal(await dao.get('month1'), null);
    await dao.set('month1', { createdAtMs: 100, documentId: 'doc1' });
    await dao.set('trialWeek', { createdAtMs: 50, documentId: 'doc0' });
    await dao.set('month1', { createdAtMs: 1797471317976, documentId: 'doc2' });
    assert.deepEqual(await dao.get('month1'), { createdAtMs: 1797471317976, documentId: 'doc2' });
  } finally {
    await knex.destroy();
  }

  const reopened = getKnex();
  try {
    const dao = new CursorsDAO(reopened);
    assert.deepEqual(await dao.get('month1'), { createdAtMs: 1797471317976, documentId: 'doc2' });
    assert.deepEqual(await dao.get('trialWeek'), { createdAtMs: 50, documentId: 'doc0' });
  } finally {
    await reopened.destroy();
  }
});
