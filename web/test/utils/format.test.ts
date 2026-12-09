import { test, expect } from 'vitest';
import { isAmountText } from '../../src/utils/format.ts';

test('isAmountText: a typed amount that is one number, 0 or more', () => {
  for (const ok of ['212', '212.50', '0', '.5']) expect(isAmountText(ok)).toBe(true);
  for (const bad of ['', ' ', '.', '1.2.3', '-5', 'abc']) expect(isAmountText(bad)).toBe(false);
});
