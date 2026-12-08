import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finiteOrNull, isObject } from '../../src/utils/values.ts';

test('isObject: objects and arrays, never null or a plain value', () => {
  assert.equal(isObject({}), true);
  assert.equal(isObject([]), true);
  assert.equal(isObject(null), false);
  assert.equal(isObject(undefined), false);
  assert.equal(isObject('text'), false);
  assert.equal(isObject(5), false);
});

test('finiteOrNull: a finite number as it is, anything else null', () => {
  assert.equal(finiteOrNull(0), 0);
  assert.equal(finiteOrNull(-2.5), -2.5);
  assert.equal(finiteOrNull(NaN), null);
  assert.equal(finiteOrNull(Infinity), null);
  assert.equal(finiteOrNull('5'), null);
  assert.equal(finiteOrNull(undefined), null);
});
