// Insights > This week: what others have owed you for a while.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import Insights from '../../src/screens/Insights.tsx';
import { localToday, shiftDay } from '../../src/utils/dates.ts';

let stillOwed: unknown[] = [];
vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(async (path: string) => {
    if (path !== '/digest') throw new Error('Not in this test');
    return {
      week: { from: '2026-12-21', to: '2026-12-27' },
      headline: 'You spent $10 this week.',
      top_categories: [],
      unusual: [],
      ahead_of_pace: [],
      price_increases: [],
      bills_paid: [],
      still_owed: stillOwed,
    };
  }),
}));
afterEach(cleanup);

test('it lists who still owes you, with a link to the card', async () => {
  stillOwed = [{ owed_by: 'Sam', name: 'Bistro', amount: 90, date: shiftDay(localToday(), -20) }];
  render(<Insights params={new URLSearchParams()} navigate={() => {}} />);
  const item = (await screen.findByText('Still owed to you')).parentElement!;
  expect(item.textContent).toContain('Sam $90.00 for Bistro, 20 days ago');
  expect(item.querySelector('a')!.getAttribute('href')).toBe('#/budget?owed=all');
});

test('nobody has owed you for long: nothing about it', async () => {
  stillOwed = [];
  render(<Insights params={new URLSearchParams()} navigate={() => {}} />);
  await screen.findByText('You spent $10 this week.');
  expect(screen.queryByText('Still owed to you')).toBeNull();
});
