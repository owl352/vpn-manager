import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import type { Knex } from 'knex';
import { getKnex, migrateKnex } from '../../src/utils/db.ts';

export const migrationsPath = fileURLToPath(new URL('../../migrations', import.meta.url));

/** Migrates the test database and clears state tables. Refuses non-test databases. */
export async function setupTestDb(): Promise<Knex> {
  if (!process.env.POSTGRES_DB?.includes('test')) {
    throw new Error('integration tests require POSTGRES_DB containing "test" (see test:integration script)');
  }
  const knex = getKnex();
  await migrateKnex(knex, migrationsPath);
  await knex('refund_transfers').del();
  await knex('refunds').del();
  await knex('documents').del();
  await knex('recovery').del();
  return knex;
}
