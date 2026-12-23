import assert from 'node:assert/strict';
import test from 'node:test';
import type { DocumentWASM } from 'pshenmic-dpp';
import DocumentIndexDAO from '../../src/dao/DocumentIndexDAO.ts';
import RefundTransfersDAO from '../../src/dao/RefundTransfersDAO.ts';
import { setupTestDb } from '../utils/db.ts';

function doc(id: string): DocumentWASM {
  return {
    id: { base58: () => id },
    ownerId: { base58: () => 'o' },
    documentTypeName: 'month1',
    createdAt: 100n,
  } as unknown as DocumentWASM;
}

test('records a detected refund against the numeric document id', async () => {
  const knex = await setupTestDb();
  try {
    const ledger = new DocumentIndexDAO(knex);
    await ledger.add(doc('doc1'), 'invalid');
    const id = await ledger.idOf('doc1');
    assert.ok(id);

    await new RefundTransfersDAO(knex).record('tx1', id, 97_069_060n);

    const rows = await knex('refund_transfers').select('*');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].txid, 'tx1');
    assert.equal(Number(rows[0].document_id), id);
    assert.equal(BigInt(rows[0].amount), 97_069_060n);
  } finally {
    await knex.destroy();
  }
});

test('a duplicate txid is ignored, a different transfer is recorded', async () => {
  const knex = await setupTestDb();
  try {
    const ledger = new DocumentIndexDAO(knex);
    await ledger.add(doc('doc1'), 'invalid');
    const id = await ledger.idOf('doc1');
    assert.ok(id);
    const dao = new RefundTransfersDAO(knex);

    await dao.record('tx1', id, 1n);
    await dao.record('tx1', id, 1n);
    assert.equal((await knex('refund_transfers').select('*')).length, 1);

    await dao.record('tx2', id, 1n);
    assert.equal((await knex('refund_transfers').select('*')).length, 2);
  } finally {
    await knex.destroy();
  }
});

test('ledger ids are sequential and idOf returns null for an unknown document', async () => {
  const knex = await setupTestDb();
  try {
    const ledger = new DocumentIndexDAO(knex);
    await ledger.add(doc('a'), 'created');
    await ledger.add(doc('b'), 'invalid');

    const a = await ledger.idOf('a');
    const b = await ledger.idOf('b');
    assert.ok(a && b && b > a);
    assert.equal(await ledger.idOf('missing'), null);
  } finally {
    await knex.destroy();
  }
});
