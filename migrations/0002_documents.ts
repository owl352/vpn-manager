import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('documents', (table) => {
    table.text('document_id').primary();
    table.text('owner_id').notNullable().index();
    table.text('document_type').notNullable();
    table.bigInteger('created_at_ms').notNullable().index();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('documents');
}
