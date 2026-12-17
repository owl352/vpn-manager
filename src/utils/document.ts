import type { DocumentWASM } from 'pshenmic-dpp';

export function getDocumentCreatedAtMs(document: DocumentWASM): number {
  if (document.createdAt === undefined) {
    throw new Error(`Document ${document.id.base58()} has no $createdAt`);
  }
  return Number(document.createdAt);
}
