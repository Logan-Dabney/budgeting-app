import { afterEach, expect, test } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Bar } from '../../src/components/Bar.tsx';

afterEach(cleanup);

const width = (value: number, max: number) => {
  const { container } = render(<Bar value={value} max={max} />);
  return container.querySelector<HTMLElement>('.bar-fill')?.style.width;
};

// Issue #150, finding 6: a negative width isn't valid CSS, so the fill took the whole bar.
test('a value below 0 draws an empty bar, not a full one', () => {
  expect(width(-45.2, 100)).toBe('0%');
});

test('the fill stays between 0 and 100%', () => {
  expect(width(50, 200)).toBe('25%');
  expect(width(300, 100)).toBe('100%');
  expect(width(10, 0)).toBe('100%');
  expect(width(0, 0)).toBe('0%');
});
