// Insights with nothing to work from yet (issue #183): no verdicts from $0, and no payday it doesn't know.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { api } from '../../src/api/client.ts';
import BillCalendar from '../../src/screens/BillCalendar.tsx';
import Insights from '../../src/screens/Insights.tsx';
import Retirement from '../../src/screens/Retirement.tsx';
import { thisMonth } from '../../src/utils/dates.ts';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.mocked(api).mockReset();
});

test('the bill calendar without a checking account says so, and links to adding one', async () => {
  const month = thisMonth();
  vi.mocked(api).mockResolvedValue({
    month,
    today: `${month}-10`,
    threshold: 100,
    accounts: [],
    start_balance: null,
    daily_spend: null,
    projected: false,
    max_month: month,
    totals: { bills: 0, bills_paid: 0, bills_due: 0, income: 0, funds_due: 0 },
    end_balance: null,
    low: null,
    days: [{ date: `${month}-10`, items: [] }],
  });
  render(<BillCalendar params={new URLSearchParams()} />);
  await screen.findByText(/No checking account yet/);
  expect(screen.getByRole('link', { name: 'Add accounts' }).getAttribute('href')).toBe(
    '#/settings/accounts?from=insights&back=bills',
  );
});

test('Retire has no answer without yearly spending', async () => {
  const plan = { birth_year: 1990, retire_age: 60, return_pct: 7, inflation_pct: 3, withdrawal_pct: 4, end_age: 95 };
  vi.mocked(api).mockResolvedValue({
    plan,
    saved_plan: plan,
    needs_birth_year: false,
    actuals: {
      investments: 0,
      months: 0,
      savings: 0,
      spending: 0,
      savings_rate: null,
      spare_cash: 0,
      home_equity: null,
    },
    used: { annual_spending: 0, monthly_savings: 0, home_equity: 0, spending_from: 'actual', savings_from: 'actual' },
    projection: {
      age: 36,
      retire_age: 60,
      fi_age: 36,
      fi_year: 2026,
      fi_number: 0,
      progress_pct: 100,
      monthly_needed: 0,
      at_retirement: 0,
      lasts: true,
      depleted_age: null,
      real_return_pct: 3.9,
      range: { low_return: 36, high_return: 36 },
      points: [{ age: 36, year: 2026, balance: 0 }],
    },
  });
  render(<Retirement navigate={() => {}} />);
  await screen.findByText('Not known yet');
  expect(screen.queryByText(/reached your number/)).toBeNull();
  expect(screen.queryByText(/What moves the date/)).toBeNull();
  screen.getByText('Spend each year in retirement');
});

test('Overview without a checking account links to adding one', async () => {
  vi.mocked(api).mockImplementation((path: string) =>
    path === '/forecast' ? Promise.resolve({ accounts: [] }) : new Promise(() => {}),
  );
  render(<Insights params={new URLSearchParams()} navigate={() => {}} />);
  expect((await screen.findByRole('link', { name: 'Add accounts' })).getAttribute('href')).toBe(
    '#/settings/accounts?from=insights',
  );
});

test('the cash card names its last day when no payday is known', async () => {
  vi.mocked(api).mockImplementation((path: string) =>
    path === '/forecast'
      ? Promise.resolve({
          accounts: ['Checking'],
          start_balance: 500,
          payday: null,
          end_date: '2026-12-24',
          daily_spend: 10,
          bills_total: 0,
          events: [],
          points: [
            { date: '2026-12-10', low: 500, balance: 500 },
            { date: '2026-12-24', low: 360, balance: 360 },
          ],
          low: { date: '2026-12-24', balance: 360 },
          end_balance: 360,
        })
      : new Promise(() => {}),
  );
  render(<Insights params={new URLSearchParams()} navigate={() => {}} />);
  await screen.findByRole('heading', { name: 'Cash ahead' });
  screen.getByText('On Dec 24');
  expect(screen.queryByText('After payday')).toBeNull();
});
