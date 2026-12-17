import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMaxUsers } from '../src/utils/config.ts';

test('parses MAX_USERS and treats empty as unlimited', () => {
  assert.equal(parseMaxUsers(undefined), 0);
  assert.equal(parseMaxUsers('  '), 0);
  assert.equal(parseMaxUsers('100'), 100);
  assert.throws(() => parseMaxUsers('-1'), /MAX_USERS/);
  assert.throws(() => parseMaxUsers('1.5'), /MAX_USERS/);
});
