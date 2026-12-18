import assert from 'node:assert/strict';
import test from 'node:test';
import type { DocumentWASM } from 'pshenmic-dpp';
import DocumentIndexDAO from '../../src/dao/DocumentIndexDAO.ts';
import { setupTestDb } from '../utils/db.ts';

function doc(id: string, ownerId: string, type: string, createdAtMs: number): DocumentWASM {
  return {
    id: { base58: () => id },
    ownerId: { base58: () => ownerId },
    documentTypeName: type,
    createdAt: BigInt(createdAtMs),
  } as unknown as DocumentWASM;
}

test('ledger stores outcomes and dedups by document id', async () => {
  const knex = await setupTestDb();
  try {
    const dao = new DocumentIndexDAO(knex);

    assert.equal(await dao.has('doc1'), false);
    await dao.add(doc('doc1', 'owner1', 'month1', 100), 'created');
    assert.equal(await dao.has('doc1'), true);

    await dao.add(doc('doc1', 'owner1', 'month1', 100), 'created');
    const rows = await knex('documents').select('*');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].outcome, 'created');
    assert.equal(rows[0].owner_id, 'owner1');
    assert.equal(Number(rows[0].created_at_ms), 100);
  } finally {
    await knex.destroy();
  }
});

test('lastCursor returns the max document per type and null when empty', async () => {
  const knex = await setupTestDb();
  try {
    const dao = new DocumentIndexDAO(knex);
    assert.equal(await dao.lastCursor('month1'), null);

    await dao.add(doc('a', 'o', 'month1', 100), 'created');
    await dao.add(doc('c', 'o', 'month1', 200), 'renewed');
    await dao.add(doc('x', 'o', 'month2', 50), 'invalid');

    assert.deepEqual(await dao.lastCursor('month1'), { createdAtMs: 200, documentId: 'c' });
    assert.deepEqual(await dao.lastCursor('month2'), { createdAtMs: 50, documentId: 'x' });
  } finally {
    await knex.destroy();
  }
});

test('lastCursor tie-breaks by document id at equal createdAt', async () => {
  const knex = await setupTestDb();
  try {
    const dao = new DocumentIndexDAO(knex);
    await dao.add(doc('a', 'o', 'month1', 100), 'created');
    await dao.add(doc('b', 'o', 'month1', 100), 'renewed');

    assert.deepEqual(await dao.lastCursor('month1'), { createdAtMs: 100, documentId: 'b' });
  } finally {
    await knex.destroy();
  }
});
