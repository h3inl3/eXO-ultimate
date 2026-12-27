import { test } from 'node:test';
import assert from 'node:assert/strict';
import { olderThan } from './version.ts';

test('olderThan compares version numbers, not text', () => {
  assert.equal(olderThan('0.9.0', '0.10.0'), true);
  assert.equal(olderThan('0.10.0', '0.9.0'), false);
  assert.equal(olderThan('1.0.0', '1.0.0'), false);
  assert.equal(olderThan('1.0', '1.0.1'), true);
  assert.equal(olderThan('2.0.0', '1.9.9'), false);
});
