import assert from 'node:assert/strict';
import test from 'node:test';
import { dropKnex, migrateKnex } from '../../src/utils/db.ts';
import { migrationsPath, setupTestDb } from '../utils/db.ts';

test('db:drop clears the schema and db:migrate rebuilds it from scratch', async () => {
  const knex = await setupTestDb();
  try {
    assert.equal(await knex.schema.hasTable('documents'), true);

    await dropKnex(knex);
    assert.equal(await knex.schema.hasTable('documents'), false);
    assert.equal(await knex.schema.hasTable('refunds'), false);

    await migrateKnex(knex, migrationsPath);
    assert.equal(await knex.schema.hasTable('documents'), true);
    assert.equal(await knex.schema.hasTable('refunds'), true);
    assert.equal(await knex.schema.hasTable('recovery'), true);
  } finally {
    await knex.destroy();
  }
});
