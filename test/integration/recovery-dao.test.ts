import assert from 'node:assert/strict';
import test from 'node:test';
import RecoveryDAO from '../../src/dao/RecoveryDAO.ts';
import { setupTestDb } from '../utils/db.ts';

test('persists the moderation cutoff across restarts', async () => {
  const knex = await setupTestDb();
  try {
    const dao = new RecoveryDAO(knex);
    assert.equal(await dao.getModerationCutoff(), null);

    await dao.setModerationCutoff(1_800_000_000_000);
    assert.equal(await dao.getModerationCutoff(), 1_800_000_000_000);

    await dao.setModerationCutoff(1_900_000_000_000);
    assert.equal(await dao.getModerationCutoff(), 1_900_000_000_000);
  } finally {
    await knex.destroy();
  }
});
