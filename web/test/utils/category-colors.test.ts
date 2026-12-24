import { expect, test } from 'vitest';
import css from '../../src/styles.css?raw';
import { categoryColor } from '../../src/utils/category-colors.ts';

test('a built-in category has its own color, in any case; no category counts as other', () => {
  expect(categoryColor('Dining Out')).toBe('dining');
  expect(categoryColor(null)).toBe('other');
});

test('a category you made always gets the same color, one the styles have', () => {
  for (const name of ['Pets', 'Kids', 'Gifts', 'Hobbies']) {
    expect(categoryColor(name)).toBe(categoryColor(name.toLowerCase()));
    expect(css).toContain(`--tint-${categoryColor(name)}:`);
  }
});
