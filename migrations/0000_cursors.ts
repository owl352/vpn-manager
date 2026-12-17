import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('cursors', (table) => {
    table.text('document_type').primary();
    table.bigInteger('created_at_ms').notNullable();
    table.text('document_id').notNullable();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('cursors');
}
