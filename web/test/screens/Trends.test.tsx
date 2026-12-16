// Trends (issue #151 finding 25): a phone can't show a `title` tooltip, so each month's total
// spending is read by tapping or focusing its bar, as in LineChart.
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import Trends from '../../src/screens/Trends.tsx';

vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async () => ({
    months: ['2026-10', '2026-11', '2026-12'],
    totals: [1200, 950, 300],
    last_month: '2026-11',
    so_far: { total: 300, last_total: 400 },
    categories: [],
    callouts: [],
  })),
}));

afterEach(cleanup);

const readout = () => document.querySelector('.chart-readout')?.textContent;

test('the readout starts on last month, and a tapped or focused bar shows its month and amount', async () => {
  render(<Trends navigate={() => {}} />);
  const october = await screen.findByRole('button', { name: 'October 2026: $1,200' });
  expect(readout()).toBe('$950November 2026');
  expect(screen.getByRole('button', { name: 'November 2026: $950' }).getAttribute('aria-pressed')).toBe('true');

  fireEvent.click(october);
  expect(readout()).toBe('$1,200October 2026');
  expect(october.getAttribute('aria-pressed')).toBe('true');

  // This month isn't over, and says so.
  fireEvent.focus(screen.getByRole('button', { name: 'December 2026 so far: $300' }));
  expect(readout()).toBe('$300December 2026 so far');
});
