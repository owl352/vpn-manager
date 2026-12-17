import assert from 'node:assert/strict';
import test from 'node:test';
import RefundJournal from '../../src/dao/RefundJournal.ts';
import { getKnex } from '../../src/utils/db.ts';
import { setupTestDb } from '../utils/db.ts';

test('persists refund statuses so retries do not refund twice', async () => {
  const knex = await setupTestDb();
  try {
    const journal = new RefundJournal(knex);

    assert.equal(await journal.get('doc1'), null);
    await journal.markPending('doc1');
    assert.equal(await journal.get('doc1'), 'pending');
    await journal.markDone('doc1');
    assert.equal(await journal.get('doc1'), 'done');
    await journal.markSkipped('doc2');
    assert.equal(await journal.get('doc2'), 'skipped');
  } finally {
    await knex.destroy();
  }

  const reopened = getKnex();
  try {
    const journal = new RefundJournal(reopened);
    assert.equal(await journal.get('doc1'), 'done');
    assert.equal(await journal.get('doc2'), 'skipped');
  } finally {
    await reopened.destroy();
  }
});

test('holds backlog refunds for review and preserves their payout details', async () => {
  const knex = await setupTestDb();
  try {
    const journal = new RefundJournal(knex);

    await journal.markReview('doc1', 'owner1', 123_456_789n);
    assert.equal(await journal.get('doc1'), 'review');
    assert.deepEqual(await journal.getReview('doc1'), {
      documentId: 'doc1',
      ownerId: 'owner1',
      amount: 123_456_789n,
    });
    assert.deepEqual(await journal.listReviews(), [
      { documentId: 'doc1', ownerId: 'owner1', amount: 123_456_789n },
    ]);

    // Approving moves it out of the review queue but keeps the payout details.
    await journal.markDone('doc1');
    assert.equal(await journal.get('doc1'), 'done');
    assert.equal(await journal.getReview('doc1'), null);
    assert.deepEqual(await journal.listReviews(), []);
  } finally {
    await knex.destroy();
  }
});
