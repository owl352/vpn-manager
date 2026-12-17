import { DOCUMENT_MARKER_PREFIX } from '../constants.ts';

export interface DocumentWatermark {
  /** null for legacy markers written before the marker carried a timestamp. */
  createdAtMs: number | null;
  documentId: string;
}

// Stored in the user description together with expiry so a retry after a
// partial failure can detect the already-applied document without a second write.
// The timestamp turns the marker into a watermark: sync is createdAt-ordered, so
// everything at or below it is processed and can be skipped without derivation.
export function encodeDocumentMarker(createdAtMs: number, documentId: string): string {
  return `${DOCUMENT_MARKER_PREFIX}${createdAtMs}:${documentId}`;
}

export function parseDocumentMarker(description: string | null): DocumentWatermark | null {
  if (!description?.startsWith(DOCUMENT_MARKER_PREFIX)) {
    return null;
  }
  const payload = description.slice(DOCUMENT_MARKER_PREFIX.length);
  // Base58 document ids never contain ':', so its presence marks the new format.
  const separator = payload.indexOf(':');
  if (separator === -1) {
    return payload ? { createdAtMs: null, documentId: payload } : null;
  }
  const createdAtMs = Number(payload.slice(0, separator));
  const documentId = payload.slice(separator + 1);
  if (!Number.isSafeInteger(createdAtMs) || createdAtMs < 0 || !documentId) {
    return null;
  }
  return { createdAtMs, documentId };
}
