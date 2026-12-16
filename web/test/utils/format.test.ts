import { test, expect } from 'vitest';
import { isAmountText, keepAmountChars } from '../../src/utils/format.ts';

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
