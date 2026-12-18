import knex, { type Knex } from 'knex';

export function getKnex(): Knex {
  const { POSTGRES_HOST, POSTGRES_PORT, POSTGRES_USER, POSTGRES_DB, POSTGRES_PASS, POSTGRES_SSL } = process.env;
  return knex({
    client: 'pg',
    connection: {
      host: POSTGRES_HOST ?? '127.0.0.1',
      port: Number(POSTGRES_PORT ?? 5432),
      ...(POSTGRES_USER ? { user: POSTGRES_USER } : {}),
      ...(POSTGRES_DB ? { database: POSTGRES_DB } : {}),
      ...(POSTGRES_PASS ? { password: POSTGRES_PASS } : {}),
      ssl: POSTGRES_SSL ? { rejectUnauthorized: false } : false,
    },
  });
}

export async function migrateKnex(knex: Knex, migrationsPath: string): Promise<void> {
  await knex.migrate.latest({ directory: migrationsPath });
}

/** Drop all tables (including migration history) for a clean rebuild, keeping the schema. */
export async function dropKnex(knex: Knex): Promise<void> {
  const { rows } = await knex.raw(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
  );
  for (const { tablename } of rows) {
    await knex.raw(`DROP TABLE IF EXISTS "public"."${tablename}" CASCADE`);
  }
}
