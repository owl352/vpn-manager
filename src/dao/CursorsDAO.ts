import type { Knex } from 'knex';
import type { Cursor } from '../types.ts';

interface CursorRow {
  document_type: string;
  // pg returns bigint columns as strings
  created_at_ms: string;
  document_id: string;
}

export default class CursorsDAO {
  private readonly knex: Knex;

  constructor(knex: Knex) {
    this.knex = knex;
  }

  async get(documentType: string): Promise<Cursor | null> {
    const row = await this.knex<CursorRow>('cursors')
      .where({ document_type: documentType })
      .first();
    return row ? { createdAtMs: Number(row.created_at_ms), documentId: row.document_id } : null;
  }

  async set(documentType: string, cursor: Cursor): Promise<void> {
    await this.knex('cursors')
      .insert({
        document_type: documentType,
        created_at_ms: cursor.createdAtMs,
        document_id: cursor.documentId,
      })
      .onConflict('document_type')
      .merge();
  }
}
