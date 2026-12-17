import { readFile, unlink } from 'node:fs/promises';
import type { Knex } from 'knex';
import type { RefundStatus } from '../dao/RefundJournal.ts';
import { isFileNotFound, parseCursorMap } from './cursorFile.ts';

// shortcut: one-time JSON -> SQL import, remove once every deployment has migrated.
export async function importLegacyState(knex: Knex, legacyStateFile: string): Promise<void> {
  await importLegacyCursors(knex, legacyStateFile);
  await importLegacyRefunds(knex, `${legacyStateFile}.refunds.json`);
}

async function readLegacyJson(filePath: string): Promise<unknown | null> {
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if (isFileNotFound(error)) {
      return null;
    }
    throw error;
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch (error) {
    throw new Error(`Invalid JSON in legacy state file: ${filePath}`, { cause: error });
  }
}

async function importLegacyCursors(knex: Knex, filePath: string): Promise<void> {
  const parsed = await readLegacyJson(filePath);
  if (parsed === null) {
    return;
  }
  const cursors = parseCursorMap(parsed);
  if (!cursors) {
    throw new Error(`Invalid cursor file structure: ${filePath}`);
  }
  const rows = Object.entries(cursors).map(([documentType, cursor]) => ({
    document_type: documentType,
    created_at_ms: cursor.createdAtMs,
    document_id: cursor.documentId,
  }));
  if (rows.length > 0) {
    // Existing DB rows win: the import must never roll state back.
    await knex('cursors').insert(rows).onConflict('document_type').ignore();
  }
  await unlink(filePath);
}

async function importLegacyRefunds(knex: Knex, filePath: string): Promise<void> {
  const parsed = await readLegacyJson(filePath);
  if (parsed === null) {
    return;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Invalid refund journal structure: ${filePath}`);
  }
  const rows: Array<{ document_id: string; status: RefundStatus }> = [];
  for (const [documentId, status] of Object.entries(parsed)) {
    if (
      documentId.length === 0 ||
      (status !== 'pending' && status !== 'done' && status !== 'skipped')
    ) {
      throw new Error(`Invalid refund journal structure: ${filePath}`);
    }
    rows.push({ document_id: documentId, status });
  }
  if (rows.length > 0) {
    await knex('refunds').insert(rows).onConflict('document_id').ignore();
  }
  await unlink(filePath);
}
