import assert from 'node:assert/strict';
import test from 'node:test';
import { DOCUMENT_MARKER_PREFIX } from '../src/constants.ts';
import { encodeDocumentMarker, parseDocumentMarker } from '../src/utils/documentMarker.ts';

test('watermark marker round-trips', () => {
  const encoded = encodeDocumentMarker(1_800_000_000_000, 'doc1');
  assert.deepEqual(parseDocumentMarker(encoded), {
    createdAtMs: 1_800_000_000_000,
    documentId: 'doc1',
  });
});

test('legacy marker parses without a timestamp', () => {
  assert.deepEqual(parseDocumentMarker(`${DOCUMENT_MARKER_PREFIX}doc1`), {
    createdAtMs: null,
    documentId: 'doc1',
  });
});

test('rejects foreign or corrupt descriptions', () => {
  assert.equal(parseDocumentMarker(null), null);
  assert.equal(parseDocumentMarker('some other description'), null);
  assert.equal(parseDocumentMarker(DOCUMENT_MARKER_PREFIX), null);
  assert.equal(parseDocumentMarker(`${DOCUMENT_MARKER_PREFIX}not-a-number:doc1`), null);
  assert.equal(parseDocumentMarker(`${DOCUMENT_MARKER_PREFIX}123:`), null);
});
