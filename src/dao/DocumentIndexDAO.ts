import type { Knex } from 'knex';
import type { DocumentWASM } from 'pshenmic-dpp';
import type { Cursor } from '../types.ts';
import { getDocumentCreatedAtMs } from '../utils/document.ts';

interface DocumentRow {
  document_id: string;
  document_type: string;
  // pg returns bigint columns as strings
  created_at_ms: string;
}

// Full processing history of the chain: one row per processed document with its
// outcome. Supplies both the sync cursor (last row per type) and dedup (row exists).
// Rebuildable from the chain by a full resync, so it stays a projection, never truth.
export default class DocumentIndexDAO {
  private readonly knex: Knex;

  constructor(knex: Knex) {
    this.knex = knex;
  }

  async add(document: DocumentWASM, outcome: string): Promise<void> {
    await this.knex('documents')
      .insert({
        document_id: document.id.base58(),
        owner_id: document.ownerId.base58(),
        document_type: document.documentTypeName,
        created_at_ms: getDocumentCreatedAtMs(document),
        outcome,
      })
      .onConflict('document_id')
      .ignore();
  }

  async has(documentId: string): Promise<boolean> {
    const row = await this.knex('documents').where({ document_id: documentId }).first();
    return row !== undefined;
  }

  async idOf(documentId: string): Promise<number | null> {
    const row = await this.knex('documents').where({ document_id: documentId }).first('id');
    return row ? Number(row.id) : null;
  }

  async lastCursor(documentType: string): Promise<Cursor | null> {
    const row = await this.knex<DocumentRow>('documents')
      .where({ document_type: documentType })
      .orderBy('created_at_ms', 'desc')
      .orderBy('document_id', 'desc')
      .first();
    return row ? { createdAtMs: Number(row.created_at_ms), documentId: row.document_id } : null;
  }
}
