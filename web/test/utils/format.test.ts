import { test, expect } from 'vitest';
import { fmt, fmt0, isAmountText, keepAmountChars, parseAmountSearch, plural } from '../../src/utils/format.ts';

test('isAmountText: a typed amount that is one number, 0 or more', () => {
  for (const ok of ['212', '212.50', '0', '.5']) expect(isAmountText(ok)).toBe(true);
  for (const bad of ['', ' ', '.', '1.2.3', '-5', 'abc']) expect(isAmountText(bad)).toBe(false);
});

test('keepAmountChars: only digits and points, as an amount is typed', () => {
  expect(keepAmountChars('$1,234.50')).toBe('1234.50');
  expect(keepAmountChars('45O')).toBe('45');
  expect(keepAmountChars('4.5.0')).toBe('4.5.0'); // isAmountText says it's not one number
  expect(keepAmountChars('-5')).toBe('5');
  expect(keepAmountChars('')).toBe('');
});

// Issue #150, finding 18: Intl writes a hyphen.
test('fmt and fmt0: a real minus sign for negative amounts', () => {
  expect(fmt(-45.2)).toBe('−$45.20');
  expect(fmt0(-1235)).toBe('−$1,235');
  expect(fmt(1234.5)).toBe('$1,234.50');
});

// PR #168 review: Intl signs an amount that rounds to 0 from below ('−$0').
test('fmt and fmt0: an amount that rounds to 0 from below has no minus sign', () => {
  expect(fmt0(-0.4)).toBe('$0');
  expect(fmt(-0.004)).toBe('$0.00');
  expect(fmt0(-0.6)).toBe('−$1');
  expect(fmt(-0.05)).toBe('−$0.05');
});

test('plural: the word for one, or for more', () => {
  expect(plural(1, 'category', 'categories')).toBe('1 category');
  expect(plural(2, 'category', 'categories')).toBe('2 categories');
  expect(plural(0, 'sale')).toBe('0 sales');
  expect(plural(1, 'sale')).toBe('1 sale');
});

// The server's search reads amounts the same way (server/test/utils/money.test.ts).
test('parseAmountSearch: whole dollars, tens of cents and cents', () => {
  expect(parseAmountSearch('84')).toEqual({ from: 8400, to: 8499 });
  expect(parseAmountSearch('$84.1')).toEqual({ from: 8410, to: 8419 });
  expect(parseAmountSearch(' 1,234.50 ')).toEqual({ from: 123450, to: 123450 });
  expect(parseAmountSearch('+600.')).toEqual({ from: 60000, to: 60099 });
  for (const text of ['', 'amazon', '7-eleven', '1.234', '12,34', '$']) expect(parseAmountSearch(text)).toBeNull();
});
