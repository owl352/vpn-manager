import type { Knex } from 'knex';
import type { DocumentWASM } from 'pshenmic-dpp';
import { getDocumentCreatedAtMs } from '../utils/document.ts';

// Read model of the chain for the panel: one row per granted purchase.
// Fully rebuildable by a full resync, so it stays a cache, never a source of truth.
export default class DocumentIndexDAO {
  private readonly knex: Knex;

  constructor(knex: Knex) {
    this.knex = knex;
  }

  async add(document: DocumentWASM): Promise<void> {
    await this.knex('documents')
      .insert({
        document_id: document.id.base58(),
        owner_id: document.ownerId.base58(),
        document_type: document.documentTypeName,
        created_at_ms: getDocumentCreatedAtMs(document),
      })
      .onConflict('document_id')
      .ignore();
  }
}
