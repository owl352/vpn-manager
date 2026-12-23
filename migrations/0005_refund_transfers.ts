import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // Sequential numeric id for ledger documents; detected refunds reference it.
  await knex.schema.alterTable('documents', (table) => {
    table.bigIncrements('id', { primaryKey: false });
    table.unique('id');
  });
  await knex.schema.createTable('refund_transfers', (table) => {
    table.text('txid').primary();
    table.bigInteger('document_id').notNullable().references('id').inTable('documents');
    table.bigInteger('amount').notNullable();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('refund_transfers');
  await knex.schema.alterTable('documents', (table) => {
    table.dropUnique('id');
    table.dropColumn('id');
  });
}
