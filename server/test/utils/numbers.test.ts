import { test } from 'node:test';
import assert from 'node:assert/strict';
import { median, percentOf } from '../../src/utils/numbers.ts';

test('percentOf: one decimal place, 0 for a whole of 0', () => {
  assert.equal(percentOf(1, 3), 33.3);
  assert.equal(percentOf(2, 3), 66.7);
  assert.equal(percentOf(50, 200), 25);
  assert.equal(percentOf(-50, 200), -25);
  assert.equal(percentOf(50, -200), -25);
  assert.equal(percentOf(0, 10), 0);
  assert.equal(percentOf(10, 0), 0);
  assert.equal(percentOf(3, 2), 150);
  assert.equal(percentOf(1, 2000), 0.1); // 0.05 rounds up
  assert.equal(percentOf(-1, 2000), -0); // -0.05 rounds toward +infinity, to -0
});

test('median: the middle value, the mean of the middle two for an even count', () => {
  assert.equal(median([30, 1, 7]), 7);
  assert.equal(median([31, 28, 30, 31]), 30.5);
  assert.equal(median([5]), 5);
  assert.equal(median([-3, -1, -2]), -2);
  assert.ok(Number.isNaN(median([])));
  const xs = [3, 1, 2];
  median(xs);
  assert.deepEqual(xs, [3, 1, 2], 'leaves the list as it was');
});
