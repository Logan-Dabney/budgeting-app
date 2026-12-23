// The monthly report (issue #183): what stood out is coloured by direction, and it leads back to Month end.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Report from '../../src/screens/Report.tsx';

vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async () => ({
    has_data: true,
    label: 'November',
    totals: {
      income: 3000,
      spent: 2000,
      leftover: 1000,
      saved_pct: 33,
      budgeted: 0,
      bills: 900,
      everyday: 1100,
      uncategorized_in: 500,
    },
    previous: { label: 'October', spent: 1900, spent_change: 100 },
    net_worth: null,
    notable: [
      { kind: 'up', text: 'Dining Out was up $80' },
      { kind: 'down', text: 'Groceries was down $90' },
    ],
    categories: [],
    top_merchants: [],
    biggest: [],
    income: [],
    leftover: {
      amount: 900,
      applied: [],
      suggestions: [],
      owed: { held_back: 90, paid_back: 40, still_owed: 50 },
    },
  })),
}));

afterEach(cleanup);

test('spending more is red, spending less is green, and the header leads back to that month end', async () => {
  render(<Report params={new URLSearchParams({ month: '2026-11' })} navigate={() => {}} />);
  const bubble = (text: string) => screen.getByText(text).closest('li')?.querySelector('.alert-icon')?.className;
  await screen.findByText('Dining Out was up $80');
  expect(bubble('Dining Out was up $80')).toBe('alert-icon price');
  expect(bubble('Groceries was down $90')).toBe('alert-icon digest');
  expect(screen.getByRole('link', { name: /Month end/ }).getAttribute('href')).toBe('#/month-end?month=2026-11');
  screen.getByText('Left over in November');
  // Less than the $1,000: you paid for others, and rollover categories keep some.
  screen.getByText('Your $900 left to plan');
  screen.getByText(
    'This leaves out $90.00 you paid for other people and includes $40.00 people paid you back. $50.00 is still owed to you.',
  );
  screen.getByText(/\$500 came in without a category/);
});

test("December's report leads to the year in review, and no other month's does", async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-03T12:00:00') });
  const navigate = vi.fn();
  render(<Report params={new URLSearchParams({ month: '2026-12' })} navigate={navigate} />);
  fireEvent.click(await screen.findByRole('button', { name: 'See your 2026 in review' }));
  expect(navigate).toHaveBeenCalledWith('year', { year: 2026, from: 'report' });
  cleanup();
  render(<Report params={new URLSearchParams({ month: '2026-11' })} navigate={navigate} />);
  await screen.findByText('Dining Out was up $80');
  expect(screen.queryByRole('button', { name: /in review/ })).toBeNull();
  vi.useRealTimers();
});
