import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // The ledger becomes the full processing history (every outcome), so it also
  // supplies the sync cursor; the separate cursors table is no longer needed.
  await knex.schema.alterTable('documents', (table) => {
    table.text('outcome');
  });
  await knex.schema.dropTableIfExists('cursors');
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.createTable('cursors', (table) => {
    table.text('document_type').primary();
    table.bigInteger('created_at_ms').notNullable();
    table.text('document_id').notNullable();
  });
  await knex.schema.alterTable('documents', (table) => {
    table.dropColumn('outcome');
  });
}
