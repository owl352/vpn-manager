import type { Cursor, CursorMap } from '../types.ts';

export function isFileNotFound(error: unknown): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function parseCursor(value: unknown): Cursor | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const cursor = value as Record<string, unknown>;
  if (
    typeof cursor.createdAtMs !== 'number' ||
    !Number.isFinite(cursor.createdAtMs) ||
    typeof cursor.documentId !== 'string' ||
    cursor.documentId.length === 0
  ) {
    return null;
  }
  return { createdAtMs: cursor.createdAtMs, documentId: cursor.documentId };
}

export function parseCursorMap(value: unknown): CursorMap | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const result: CursorMap = {};
  for (const [documentType, rawCursor] of Object.entries(value)) {
    const cursor = parseCursor(rawCursor);
    if (documentType.length === 0 || !cursor) {
      return null;
    }
    result[documentType] = cursor;
  }
  return result;
}
