import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import CursorsDAO from '../../src/dao/CursorsDAO.ts';
import RefundJournal from '../../src/dao/RefundJournal.ts';
import { migrateKnex } from '../../src/utils/db.ts';
import { importLegacyState } from '../../src/utils/legacyState.ts';
import { migrationsPath, setupTestDb } from '../utils/db.ts';

test('migrations are idempotent', async () => {
  const knex = await setupTestDb();
  try {
    await migrateKnex(knex, migrationsPath);
    assert.equal(await knex.schema.hasTable('cursors'), true);
    assert.equal(await knex.schema.hasTable('refunds'), true);
  } finally {
    await knex.destroy();
  }
});

test('imports legacy json state once and removes the files', async () => {
  const knex = await setupTestDb();
  const directory = await mkdtemp(join(tmpdir(), 'manager-legacy-'));
  const cursorFile = join(directory, 'state.json');
  const refundFile = join(directory, 'state.json.refunds.json');
  try {
    await writeFile(cursorFile, JSON.stringify({ month1: { createdAtMs: 100, documentId: 'doc1' } }));
    await writeFile(refundFile, JSON.stringify({ doc1: 'skipped' }));

    await importLegacyState(knex, cursorFile);
    assert.deepEqual(await new CursorsDAO(knex).get('month1'), { createdAtMs: 100, documentId: 'doc1' });
    assert.equal(await new RefundJournal(knex).get('doc1'), 'skipped');
    await assert.rejects(readFile(cursorFile), { code: 'ENOENT' });
    await assert.rejects(readFile(refundFile), { code: 'ENOENT' });

    // Existing DB rows win over a reappearing legacy file.
    await new CursorsDAO(knex).set('month1', { createdAtMs: 200, documentId: 'doc2' });
    await writeFile(cursorFile, JSON.stringify({ month1: { createdAtMs: 100, documentId: 'doc1' } }));
    await importLegacyState(knex, cursorFile);
    assert.deepEqual(await new CursorsDAO(knex).get('month1'), { createdAtMs: 200, documentId: 'doc2' });
    await assert.rejects(readFile(cursorFile), { code: 'ENOENT' });
  } finally {
    await knex.destroy();
    await rm(directory, { recursive: true, force: true });
  }
});

test('rejects corrupted legacy cursor json instead of dropping it', async () => {
  const knex = await setupTestDb();
  const directory = await mkdtemp(join(tmpdir(), 'manager-legacy-'));
  try {
    const cursorFile = join(directory, 'state.json');
    await writeFile(cursorFile, JSON.stringify({ month1: { createdAtMs: 100 } }));
    await assert.rejects(importLegacyState(knex, cursorFile), /Invalid cursor file structure/);
    await readFile(cursorFile);
  } finally {
    await knex.destroy();
    await rm(directory, { recursive: true, force: true });
  }
});
