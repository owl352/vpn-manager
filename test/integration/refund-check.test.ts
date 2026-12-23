import assert from 'node:assert/strict';
import test from 'node:test';
import type { DocumentWASM } from 'pshenmic-dpp';
import DocumentIndexDAO from '../../src/dao/DocumentIndexDAO.ts';
import RefundJournal from '../../src/dao/RefundJournal.ts';
import RefundTransfersDAO from '../../src/dao/RefundTransfersDAO.ts';
import { runRefundCheck } from '../../src/refundReview.ts';
import { setupTestDb } from '../utils/db.ts';

function doc(id: string, ownerId: string, createdAtMs: number): DocumentWASM {
  return {
    id: { base58: () => id },
    ownerId: { base58: () => ownerId },
    documentTypeName: 'month1',
    createdAt: BigInt(createdAtMs),
  } as unknown as DocumentWASM;
}

test('confirms detected refunds and leaves the rest for manual review', async () => {
  const knex = await setupTestDb();
  try {
    const ledger = new DocumentIndexDAO(knex);
    const journal = new RefundJournal(knex);
    await ledger.add(doc('paid', 'ownerA', 100), 'invalid');
    await ledger.add(doc('unpaid', 'ownerB', 200), 'refunded');
    await ledger.add(doc('normal', 'ownerC', 300), 'created');
    // Replay holds problematic documents for verification.
    await journal.markReview('paid', 'ownerA', 97n);
    await journal.markReview('unpaid', 'ownerB', 97n);
    // Only 'paid' has a detected on-chain refund.
    const paidId = await ledger.idOf('paid');
    assert.ok(paidId);
    await new RefundTransfersDAO(knex).record('tx1', paidId, 97n);

    const result = await runRefundCheck(knex);

    assert.equal(result.confirmed, 1);
    assert.deepEqual(result.suspicious, ['unpaid']);
    assert.equal(await journal.get('paid'), 'done');
    assert.equal(await journal.get('unpaid'), 'review');
    assert.equal(await journal.get('normal'), null);
  } finally {
    await knex.destroy();
  }
});

test('never downgrades done or skipped refunds and is idempotent', async () => {
  const knex = await setupTestDb();
  try {
    const ledger = new DocumentIndexDAO(knex);
    const journal = new RefundJournal(knex);
    await ledger.add(doc('a', 'ownerA', 100), 'invalid');
    await ledger.add(doc('b', 'ownerB', 200), 'invalid');
    await journal.markDone('a');
    await journal.markSkipped('b');

    const first = await runRefundCheck(knex);
    const second = await runRefundCheck(knex);

    assert.equal(first.confirmed, 0);
    assert.deepEqual(first.suspicious, []);
    assert.deepEqual(second, first);
    assert.equal(await journal.get('a'), 'done');
    assert.equal(await journal.get('b'), 'skipped');
  } finally {
    await knex.destroy();
  }
});
