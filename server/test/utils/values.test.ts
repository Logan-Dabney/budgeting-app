import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  finiteOrNull,
  hasOwnKey,
  isObject,
  isPlainNumber,
  toNumberOrNull,
  trimmedOrNull,
} from '../../src/utils/values.ts';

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

test('trimmedOrNull: a string with its ends trimmed, null for blank or not a string', () => {
  assert.equal(trimmedOrNull('  Groceries '), 'Groceries');
  assert.equal(trimmedOrNull('a b'), 'a b');
  assert.equal(trimmedOrNull(''), null);
  assert.equal(trimmedOrNull('   '), null);
  assert.equal(trimmedOrNull(5), null);
  assert.equal(trimmedOrNull(null), null);
  assert.equal(trimmedOrNull(undefined), null);
});

test('toNumberOrNull: blank and missing are null, anything else goes through Number', () => {
  assert.equal(toNumberOrNull(''), null);
  assert.equal(toNumberOrNull(null), null);
  assert.equal(toNumberOrNull(undefined), null);
  assert.equal(toNumberOrNull('12.5'), 12.5);
  assert.equal(toNumberOrNull('-3'), -3);
  assert.equal(toNumberOrNull(0), 0);
  assert.equal(toNumberOrNull('0'), 0);
  assert.equal(toNumberOrNull(' '), 0); // Number(' ') is 0: only '' counts as blank
  assert.equal(toNumberOrNull(false), 0);
  assert.ok(Number.isNaN(toNumberOrNull('abc')), 'left to the caller to check');
});

test('isPlainNumber: a number, or a string that writes one plainly', () => {
  for (const ok of [0, -2.5, NaN, '12', '12.50', '12.', '.5', '-3', ' 7 '])
    assert.equal(isPlainNumber(ok), true, `${ok}`);
  for (const bad of ['', ' ', '.', '0x10', '1e3', '45O', '4.5.0', '+5', true, null, undefined, [5]])
    assert.equal(isPlainNumber(bad), false, String(bad));
});

test('hasOwnKey: own properties only, false for a missing value', () => {
  assert.equal(hasOwnKey({ name: 'x' }, 'name'), true);
  assert.equal(hasOwnKey({ name: undefined }, 'name'), true);
  assert.equal(hasOwnKey({}, 'name'), false);
  assert.equal(hasOwnKey({}, 'toString'), false);
  assert.equal(hasOwnKey(Object.create({ name: 'x' }), 'name'), false);
  assert.equal(hasOwnKey(null, 'name'), false);
  assert.equal(hasOwnKey(undefined, 'name'), false);
});
