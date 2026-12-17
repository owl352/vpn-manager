import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRecoveryTimestamp } from '../src/recover.ts';

test('parseRecoveryTimestamp accepts epoch ms and ISO 8601, rejects garbage', () => {
  assert.equal(parseRecoveryTimestamp('1800000000000'), 1_800_000_000_000);
  assert.equal(
    parseRecoveryTimestamp('2027-01-15T00:00:00.000Z'),
    Date.parse('2027-01-15T00:00:00.000Z'),
  );
  assert.throws(() => parseRecoveryTimestamp('not-a-date'), /invalid recovery timestamp/);
  assert.throws(() => parseRecoveryTimestamp(''), /invalid recovery timestamp/);
});
