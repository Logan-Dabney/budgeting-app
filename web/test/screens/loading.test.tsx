import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { api } from '../../src/api/client.ts';
import { LoadingRows } from '../../src/components/LoadingRows.tsx';
import Accounts from '../../src/screens/Accounts.tsx';
import AccountSetup from '../../src/screens/AccountSetup.tsx';
import Bills from '../../src/screens/Bills.tsx';
import Budget from '../../src/screens/Budget.tsx';
import Debt from '../../src/screens/Debt.tsx';
import Insights from '../../src/screens/Insights.tsx';
import Investments from '../../src/screens/Investments.tsx';
import MonthEnd from '../../src/screens/MonthEnd.tsx';
import Report from '../../src/screens/Report.tsx';
import YearReview from '../../src/screens/YearReview.tsx';
import Settings from '../../src/screens/Settings.tsx';

// Each test answers api() itself; by default the server never answers.
vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(() => new Promise(() => {})),
}));
afterEach(() => {
  cleanup();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(() => new Promise(() => {}));
});

const navigate = () => {};
const params = (view?: string) => new URLSearchParams(view ? { view } : {});
// The placeholder that says, to screen readers, this label.
const placeholder = (label: string) => {
  const found = screen.getAllByRole('status').find((el) => el.textContent === label);
  if (!found) throw new Error(`No placeholder for "${label}"`);
  return found;
};
// The card under this heading.
const card = async (name: string) => (await screen.findByRole('heading', { name })).closest('section') as HTMLElement;

// While the server hasn't answered, every screen shows grey rows instead of a blank page.
const screens: [string, () => ReactElement, string][] = [
  ['Budget', () => <Budget navigate={navigate} />, 'Loading the budget'],
  ['Month end', () => <MonthEnd params={params()} navigate={navigate} />, 'Loading month end'],
  ['Report', () => <Report params={params()} navigate={navigate} />, 'Loading the report'],
  ['Year in review', () => <YearReview params={params()} navigate={navigate} />, 'Loading the year'],
  ['Accounts', () => <Accounts navigate={navigate} />, 'Loading accounts'],
  ['Settings > Accounts', () => <AccountSetup params={params()} navigate={navigate} />, 'Loading accounts'],
  ['Insights > Overview', () => <Insights params={params()} navigate={navigate} />, 'Loading net worth'],
  ['Bills', () => <Bills params={params()} navigate={navigate} />, 'Loading bills'],
  ['Insights > Trends', () => <Insights params={params('trends')} navigate={navigate} />, 'Loading trends'],
  ['Insights > Invest', () => <Insights params={params('invest')} navigate={navigate} />, 'Loading investments'],
  ['Insights > Retire', () => <Insights params={params('retire')} navigate={navigate} />, 'Loading retirement'],
  ['Insights > Debt', () => <Insights params={params('debt')} navigate={navigate} />, 'Loading debt'],
  ['Insights > Taxes', () => <Insights params={params('taxes')} navigate={navigate} />, 'Loading taxes'],
  ['Insights > Ask', () => <Insights params={params('ask')} navigate={navigate} />, 'Loading Ask'],
];
test.each(screens)('%s shows a loading placeholder until the server answers', (_, ui, label) => {
  render(ui());
  expect(placeholder(label)).toBeTruthy();
});

test('a placeholder reads as its label once, not as a list of empty rows', () => {
  render(<LoadingRows label="Loading net worth" />);
  const status = screen.getByRole('status');
  expect(status.textContent).toBe('Loading net worth');
  expect(status.querySelector('.sr-only')?.textContent).toBe('Loading net worth');
  expect(screen.queryByRole('list')).toBeNull();
  expect(status.querySelector('ul')?.getAttribute('aria-hidden')).toBe('true');
});

test('every Overview card has a placeholder while it loads', () => {
  render(<Insights params={params()} navigate={navigate} />);
  for (const label of [
    'Loading this week',
    'Loading cash until payday',
    'Loading bills and subscriptions',
    'Loading savings goals',
    'Loading net worth',
  ]) {
    expect(placeholder(label)).toBeTruthy();
  }
});

test("Overview's savings goals card says it failed, with a retry", async () => {
  let goalsCalls = 0;
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === '/goals') {
      goalsCalls += 1;
      if (goalsCalls === 1) throw new Error('The server isn’t answering');
      return [];
    }
    return new Promise(() => {});
  });
  render(<Insights params={params()} navigate={navigate} />);
  fireEvent.click(within(await card('Savings goals')).getByRole('button', { name: 'Try again' }));
  expect(goalsCalls).toBe(2);
  expect(await screen.findByText(/suggests how much of your leftover/)).toBeTruthy();
});

test("Debt's retry after the settings failed to load asks for the settings again", async () => {
  let settingsCalls = 0;
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === '/settings') {
      settingsCalls += 1;
      if (settingsCalls === 1) throw new Error('The server isn’t answering');
      return { debtStrategy: 'avalanche', debtExtra: 0 };
    }
    if (path.startsWith('/debt-plan')) return { debts: [], months: 0, total_interest: 0, schedule: [] };
    if (path === '/mortgages') return { mortgages: [], unassigned_payments: [] };
    if (path === '/homes') return { homes: [], auto_available: false, usage: null };
    if (path === '/mortgage-payoff') return { mortgages: [] };
    return new Promise(() => {});
  });
  render(<Debt navigate={navigate} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(settingsCalls).toBe(2);
  expect(await screen.findByRole('heading', { name: 'Debt payoff' })).toBeTruthy();
});

test("Investments' history card says it failed, with a retry, instead of disappearing", async () => {
  let historyCalls = 0;
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === '/investments')
      return {
        accounts: [{ account_id: 'a', name: 'Brokerage', balance: 100 }],
        total: 100,
        has_cost_basis: false,
        gain: 0,
        gain_pct: null,
        income: { dividends_ytd: 0, dividends_12m: 0, deposits_12m: 0 },
        allocation: [],
        holdings: [],
        activity: [],
      };
    if (path.startsWith('/investments/history')) {
      historyCalls += 1;
      throw new Error('The server isn’t answering');
    }
    return new Promise(() => {});
  });
  render(<Investments navigate={navigate} />);
  fireEvent.click(within(await card('Over time')).getByRole('button', { name: 'Try again' }));
  expect(historyCalls).toBe(2);
});

test("Debt's home equity and mortgage cards say they failed, with a retry, instead of disappearing", async () => {
  const calls = { '/homes': 0, '/mortgages': 0 };
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === '/settings') return { debtStrategy: 'avalanche', debtExtra: 0 };
    if (path.startsWith('/debt-plan')) return { debts: [], months: 0, total_interest: 0, schedule: [] };
    if (path === '/homes' || path === '/mortgages') {
      calls[path] += 1;
      throw new Error('The server isn’t answering');
    }
    if (path === '/mortgage-payoff') return { mortgages: [] };
    return new Promise(() => {});
  });
  render(<Debt navigate={navigate} />);
  fireEvent.click(within(await card('Home equity')).getByRole('button', { name: 'Try again' }));
  expect(calls).toEqual({ '/homes': 2, '/mortgages': 1 });
  fireEvent.click(within(await card('Mortgage')).getByRole('button', { name: 'Try again' }));
  expect(calls).toEqual({ '/homes': 2, '/mortgages': 2 });
});

test('Settings keeps its Leftover money card, saying it is loading, until the server answers', () => {
  render(<Settings onSignOut={() => {}} info={null} />);
  const title = screen.getByRole('button', { name: /Leftover money/ });
  fireEvent.click(title);
  expect(within(title.closest('section')!).getByText('Loading…')).toBeTruthy();
});
