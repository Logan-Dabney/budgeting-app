// The year in review: what it says when a number covers only part of a year, and where its links go.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { YearReview as Review } from '../../../shared/types/year-review.ts';
import { api } from '../../src/api/client.ts';
import YearReview from '../../src/screens/YearReview.tsx';

vi.mock('../../src/api/client.ts', () => ({ api: vi.fn() }));

const MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const review: Review = {
  year: 2026,
  is_current: false,
  has_data: true,
  headline: '',
  // August is the highest, and the only month that went over.
  months: MONTHS.map((month, i) => ({
    month,
    income: 5000,
    spent: i === 7 ? 5200 : 3000,
    leftover: i === 7 ? -200 : 2000,
    from_funds: i === 7 ? 650 : 0,
    uncategorized_in: 0,
  })),
  totals: {
    income: 60000,
    spent: 38200,
    leftover: 21800,
    leftover_pct: 36,
    leftover_pct_from: '2026-01',
    bills: 20000,
    everyday: 18200,
    from_funds: 0,
    uncategorized_in: 0,
  },
  uncategorized: null,
  categories: [{ id: 4, name: 'Groceries', spent: 4800, monthly_average: 400, previous_spent: 6000 }],
  comparison: {
    year: 2025,
    from_month: '2026-01',
    to_month: '2026-12',
    is_whole: true,
    spent: 38200,
    previous_spent: 40000,
    changes: [{ category_id: 4, direction: 'down', text: '20% less on Groceries ($4,800 vs $6,000)' }],
  },
  short_history: null,
  biggest: [{ name: 'Hilton', amount: 748.2, date: '2026-08-16', category: 'Travel' }],
  top_places: [{ name: 'King Soopers', amount: 3800, count: 33 }],
  net_worth: {
    start: { date: '2025-12-31', net_worth: 100000 },
    end: { date: '2026-12-31', net_worth: 112000 },
    change: 12000,
    cash_change: 5000,
    investments_change: 4000,
    other_change: 0,
    debt_paid_down: 3000,
    accounts_added: [],
    went_private: [],
  },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-03T12:00:00') });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const show = async (changes: Partial<Review> = {}, query: Record<string, string> = { year: '2026' }) => {
  vi.mocked(api).mockImplementation(async (path: string) =>
    path === '/first-month' ? { month: '2025-01' } : { ...review, ...changes },
  );
  const navigate = vi.fn();
  render(<YearReview params={new URLSearchParams(query)} navigate={navigate} />);
  await screen.findByRole('heading', { name: 'Net worth' });
  return navigate;
};
const note = () => document.querySelector('.year-note')?.textContent;
const pills = () => [...document.querySelectorAll('.hero-pill')].map((p) => p.textContent);

test('a whole year next to a whole year needs no notes', async () => {
  await show();
  expect(vi.mocked(api)).toHaveBeenCalledWith('/year-review/2026');
  expect(document.querySelector('.hero .muted')?.textContent).toBe('$60,000 in, $38,200 spent · 36% left over');
  expect(pills()).toEqual(['Net worth+$12,000', 'Spending vs 2025−$1,800']);
  screen.getByText('$400 a month · $6,000 in 2025');
  expect(note()).toBeUndefined();
  expect(screen.queryByText(/of both years/)).toBeNull();
  expect(screen.queryByText(/started recording/)).toBeNull();
});

test('starts on the highest month, and a tapped one shows its own numbers and report', async () => {
  const navigate = await show();
  screen.getByText('August 2026, your highest month');
  screen.getByText(/^\$5,000 in, \$200 overspent\. \$650 of the spending came from sinking funds, which the month’s/);
  fireEvent.click(screen.getByRole('radio', { name: 'December 2026: $3,000' }));
  screen.getByText('December 2026');
  screen.getByText('$5,000 in, $2,000 left over.');
  fireEvent.click(screen.getByRole('button', { name: 'See December’s report' }));
  expect(navigate).toHaveBeenCalledWith('report', { month: '2026-12' });
  // Back from the report shows the same month.
  cleanup();
  await show();
  screen.getByText('December 2026');
});

test('with a short history it says which months each number covers, and leaves out amounts that would not match', async () => {
  await show({
    comparison: { ...review.comparison!, from_month: '2026-04', is_whole: false },
    categories: [{ ...review.categories[0], previous_spent: null }],
    short_history: { name: 'Demo Bank', first_date: '2025-03-12' },
  });
  expect(note()).toBe('The comparison with 2025 is for April to December. Demo Bank’s history starts on Mar 12, 2025.');
  expect(pills()[1]).toBe('Spending vs 2025, Apr to Dec−$1,800');
  screen.getByText('April to December of both years.');
  screen.getByText('$400 a month');
  expect(screen.queryByText('2025')).toBeNull();
});

test('says why there is no comparison, what is missing, and which months the percent is for', async () => {
  await show({
    totals: { ...review.totals, leftover_pct_from: '2026-04' },
    comparison: null,
    short_history: { name: 'Demo Bank', first_date: '2026-03-12' },
  });
  expect(note()).toBe(
    'There’s no comparison with 2025. Demo Bank’s history starts on Mar 12, 2026, so what it had before that isn’t ' +
      'in these numbers. From then on, 36% was left over in the full months (April to December).',
  );
  // Not beside the year's own amounts, which it doesn't match.
  expect(document.querySelector('.hero .muted')?.textContent).toBe('$60,000 in, $38,200 spent');
  expect(screen.queryByText(/What changed/)).toBeNull();
});

test('this year says it counts the months that are over', async () => {
  vi.setSystemTime(new Date('2026-12-23T12:00:00'));
  await show({
    is_current: true,
    months: review.months.slice(0, 11),
    comparison: { ...review.comparison!, to_month: '2026-11' },
  });
  screen.getByText('Left over in 2026 so far');
  expect(note()).toBe('2026 counts the months that are over: January to November.');
  expect(pills()[1]).toBe('Spending vs 2025, Jan to Nov−$1,800');
});

test('money in without a category is named, with the month to sort first', async () => {
  const navigate = await show({
    totals: { ...review.totals, uncategorized_in: 900 },
    uncategorized: { category_id: 12, month: '2026-03' },
  });
  screen.getByText(/\$900 came in without a category, so it isn’t counted as income/);
  fireEvent.click(screen.getByRole('button', { name: /Show March’s/ }));
  expect(navigate).toHaveBeenCalledWith('activity', { category_id: 12, month: '2026-03' });
});

test('net worth recorded from partway says since when, and names added accounts', async () => {
  await show({
    net_worth: {
      ...review.net_worth!,
      start: { date: '2026-12-02', net_worth: 100000 },
      debt_paid_down: -500,
      other_change: 3500,
      accounts_added: [
        { name: 'Car', date: '2026-12-10' },
        { name: 'Savings', date: null },
      ],
    },
  });
  expect(pills()[0]).toBe('Net worth with added accounts+$12,000');
  screen.getByText(/The app started recording it on Dec 2\./);
  screen.getByText('More debt');
  screen.getByText('$500');
  screen.getByText('Home and other');
  screen.getByText(/Car \(Dec 10, 2026\), Savings \(date not known\)/);
});

test('in January the picker stops at last year, and goes back to the first year with transactions', async () => {
  const navigate = await show({}, { year: '2027' });
  expect(vi.mocked(api)).toHaveBeenCalledWith('/year-review/2026');
  const arrow = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
  expect(arrow('Next year').disabled).toBe(true);
  fireEvent.click(arrow('Previous year'));
  expect(navigate).toHaveBeenCalledWith('year', { year: 2025 });
  cleanup();
  await show({}, { year: '2025' });
  expect(arrow('Previous year').disabled).toBe(true);
});

test('pay without a category is not called overspending', async () => {
  await show({
    totals: { ...review.totals, income: 0, leftover: -38200, leftover_pct: null, uncategorized_in: 60000 },
    uncategorized: { category_id: 12, month: '2026-03' },
    months: review.months.map((m) => ({ ...m, income: 0, leftover: -m.spent, uncategorized_in: 5500 })),
  });
  expect(screen.queryByText(/overspent/)).toBeNull();
  expect(document.querySelector('.hero')?.textContent).toMatch(
    /^Spent in 2026\$38,200\$0 in, \$60,000 without a category/,
  );
});

test("from December's report, the back link returns there", async () => {
  await show({}, { year: '2026', from: 'report' });
  expect(screen.getByRole('link', { name: /Monthly report/ }).getAttribute('href')).toBe('#/report?month=2026-12');
});

test('before a month of this year is over, it says when the year shows', async () => {
  vi.setSystemTime(new Date('2026-12-23T12:00:00'));
  vi.mocked(api).mockImplementation(async (path: string) =>
    path === '/first-month' ? { month: '2026-12' } : { ...review, is_current: true, has_data: false, months: [] },
  );
  render(<YearReview params={new URLSearchParams()} navigate={() => {}} />);
  await screen.findByText('2026 shows here once a month with transactions is over.');
});
