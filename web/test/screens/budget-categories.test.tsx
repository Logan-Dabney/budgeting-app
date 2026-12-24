import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { api } from '../../src/api/client.ts';
import { HISTORY_CHECK_MS } from '../../src/constants.ts';
import Budget from '../../src/screens/Budget.tsx';
import { monthLabel, monthName, shiftMonth, thisMonth } from '../../src/utils/dates.ts';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.mocked(api).mockReset();
});

const category = { kind: 'expense', from_funds: 0, rollover_since: null };
const summary = {
  income: 3000,
  spent: 334.8,
  budgeted: 100,
  leftover: 2665.2,
  uncategorized_in: 0,
  from_funds: 0,
  carried: 0,
  categories: [
    // Spending with no budget: the server sends remaining = -spent.
    { ...category, id: 1, name: 'Gifts', budget: 0, available: 0, spent: 380, remaining: -380 },
    // A refund that leaves the month below 0.
    { ...category, id: 2, name: 'Clothing', budget: 100, available: 100, spent: -45.2, remaining: 145.2 },
    { ...category, id: 3, name: 'Pets', budget: 0, available: 0, spent: 0, remaining: 0 },
  ],
};

// The Budget screen, with `month` as GET /api/summary sends it.
async function showBudget(month: typeof summary) {
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path.startsWith('/summary')) return month;
    if (path === '/manual-accounts') return { accounts: [] };
    if (path === '/funds') return { month: '2026-12', funds: [], totals: {} };
    if (path.startsWith('/budgets/suggested')) return { months: 3, categories: [], loading: false };
    return [];
  });
  render(<Budget navigate={() => {}} />);
  return screen.findByText('Spending by category');
}

const row = (name: string) => screen.getByText(name).closest('button') as HTMLElement;

// Issue #150, finding 6.
test('a category with spending and no budget is not "over": muted, and no bar', async () => {
  await showBudget(summary);
  const spent = screen.getByText('$380 spent');
  expect(spent.className).toBe('muted');
  expect(row('Gifts').querySelector('.bar')).toBeNull();
});

test('money in without a category is pointed out', async () => {
  await showBudget(summary);
  expect(screen.queryByText(/came in without a category/)).toBeNull();
  cleanup();
  await showBudget({ ...summary, uncategorized_in: 2262.24 });
  screen.getByText(/\$2,262 came in without a category/);
  screen.getByRole('button', { name: 'Show uncategorized' });
});

test("budgets from spending wait for a new bank's history, and show up by themselves", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let loading = true;
    await showBudget(summary);
    cleanup();
    const answer = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(async (path: string, options) => {
      if (!path.startsWith('/budgets/suggested')) return answer(path, options);
      const categories = [{ category_id: 1, name: 'Gifts', budget: 0, average: 380, suggested: 380 }];
      return loading ? { months: 0, categories: [], loading } : { months: 1, categories, loading };
    });
    render(<Budget navigate={() => {}} />);
    await screen.findByText(/Still fetching your bank's older/);
    expect(screen.queryByText('Set budgets from spending')).toBeNull();
    const summaries = () => vi.mocked(api).mock.calls.filter(([path]) => path.startsWith('/summary')).length;
    const before = summaries();
    loading = false;
    await vi.advanceTimersByTimeAsync(HISTORY_CHECK_MS);
    await screen.findByText('Set budgets from spending');
    expect(screen.queryByText(/Still fetching/)).toBeNull();
    expect(summaries()).toBe(before + 1); // the month too
    const calls = vi.mocked(api).mock.calls.length;
    await vi.advanceTimersByTimeAsync(3 * HISTORY_CHECK_MS);
    expect(vi.mocked(api).mock.calls.length).toBe(calls); // it stops looking
  } finally {
    vi.useRealTimers();
  }
});

test('no full month of history yet: Budget says when budgets from spending come', async () => {
  await showBudget({ ...summary, budgeted: 0 });
  expect(screen.queryByText(/after one full month/)).toBeNull(); // there are 3 months
  cleanup();
  const answer = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path: string, options) => {
    if (path === '/items') return [{ item_id: 'i' }];
    if (path.startsWith('/budgets/suggested')) return { months: 0, categories: [], loading: false };
    return answer(path, options);
  });
  render(<Budget navigate={() => {}} />);
  await screen.findByText(/after one full month/);
});

test('a category that nets below 0 draws an empty bar, with a real minus sign', async () => {
  await showBudget(summary);
  expect(row('Clothing').querySelector<HTMLElement>('.bar-fill')?.style.width).toBe('0%');
  expect(row('Clothing').textContent).toContain('−$45.20 of $100');
});

// Issue #150, finding 18.
test('one category with no budget is "1 category"', async () => {
  await showBudget(summary);
  expect(screen.getByText('1 category with no budget or spending')).toBeTruthy();
});

test.each([0, -50])('the ring draws only its track when the month has spent %d', async (spent) => {
  await showBudget({ ...summary, spent });
  expect(document.querySelectorAll('.ring circle')).toHaveLength(1);
});

// PR #168 review: a month below 0 read '-45% of budget spent'.
test('the ring says 0%, not a negative percent, when the month nets below 0', async () => {
  await showBudget({ ...summary, spent: -45 });
  expect(screen.getByRole('img', { name: '0% of budget spent' })).toBeTruthy();
  expect(document.querySelector('.ring-label b')?.textContent).toBe('0%');
});

// Issue #150, finding 9.
test('the on-track line says which pay and bills it counts', async () => {
  const projected = { date: '2026-12-31', leftover: 1270, income_expected: 2600, bills_due: 0.4 };
  await showBudget({ ...summary, projected } as typeof summary);
  expect(document.querySelector('.on-track')?.textContent).toBe(
    "At this pace you'll have about $1,270 left on Dec 31. Counts $2,600 of pay still to come.",
  );
  cleanup();
  await showBudget({ ...summary, projected: { ...projected, bills_due: 370 } } as typeof summary);
  screen.getByText(/Counts \$2,600 of pay still to come and \$370 of bills still due\./);
  cleanup();
  await showBudget({ ...summary, projected: { ...projected, income_expected: 0 } } as typeof summary);
  expect(screen.queryByText(/Counts/)).toBeNull();
});

// ---- Month end, which has no tab ---------------------------------------------------------

const LAST_MONTH = shiftMonth(thisMonth(), -1);
const showWithPlan = async (plan: () => unknown) => {
  await showBudget(summary);
  cleanup();
  const answer = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation(async (path: string, options) =>
    path === `/months/${LAST_MONTH}/suggestions` ? plan() : answer(path, options),
  );
  render(<Budget navigate={() => {}} />);
  await screen.findByText('Spending by category');
};
const offer = () => screen.queryByRole('link', { name: /left to plan/ });
const quietLink = () => screen.queryByRole('link', { name: /^Month end for/ });

test('Budget offers last month’s leftover until its plan is used, and only on this month', async () => {
  await showWithPlan(() => ({ leftover: 842.6, suggestions: [{}], applied: [] }));
  expect((await screen.findByRole('link', { name: /left to plan/ })).textContent).toContain(
    `${monthName(LAST_MONTH)} is over, with $843 left to plan`,
  );
  expect(offer()!.getAttribute('href')).toBe(`#/month-end?month=${LAST_MONTH}`);
  expect(quietLink()).toBeNull();
});

test.each([
  ['its plan was used', () => ({ leftover: 842.6, suggestions: [{}], applied: [{ id: 1 }] })],
  ['nothing was left over', () => ({ leftover: -20, suggestions: [], shortfall: {} })],
  ['it can’t be loaded', () => Promise.reject(new Error('offline'))],
])('when %s, Budget only links to Month end', async (_, plan) => {
  await showWithPlan(plan);
  await vi.waitFor(() => expect(quietLink()?.textContent).toContain(`Month end for ${monthLabel(LAST_MONTH)}`));
  expect(quietLink()!.getAttribute('href')).toBe(`#/month-end?month=${LAST_MONTH}`);
  expect(offer()).toBeNull();
});
