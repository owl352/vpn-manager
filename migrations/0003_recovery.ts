import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // Single row (id=1): refunds for documents created at or before this moment
  // (the backlog accumulated while the manager was down) require manual approval.
  await knex.schema.createTable('recovery', (table) => {
    table.integer('id').primary();
    table.bigInteger('moderation_cutoff_ms').notNullable();
  });

  await knex.schema.alterTable('refunds', (table) => {
    table.text('owner_id');
    table.bigInteger('amount');
  });
  await knex.raw('ALTER TABLE refunds DROP CONSTRAINT refunds_status_check');
  await knex.raw(
    "ALTER TABLE refunds ADD CONSTRAINT refunds_status_check CHECK (status IN ('pending', 'done', 'skipped', 'review'))",
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('ALTER TABLE refunds DROP CONSTRAINT refunds_status_check');
  await knex.raw(
    "ALTER TABLE refunds ADD CONSTRAINT refunds_status_check CHECK (status IN ('pending', 'done', 'skipped'))",
  );
  await knex.schema.alterTable('refunds', (table) => {
    table.dropColumn('owner_id');
    table.dropColumn('amount');
  });
  await knex.schema.dropTableIfExists('recovery');
}
