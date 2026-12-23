import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import type { MonthEndDebt } from '../../../shared/types/debt.ts';

// The screen talks to the server only through api(); answer it here.
const calls: { path: string; method?: string; body?: unknown }[] = [];
let saved = { debtStrategy: 'avalanche', debtExtra: 0, debtMinRate: 5 };
vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string, opts: { method?: string; body?: Record<string, unknown> } = {}) => {
    calls.push({ path, method: opts.method, body: opts.body });
    if (path === '/settings' && opts.method === 'PUT') {
      saved = { ...saved, ...(opts.body as typeof saved) };
      return saved;
    }
    if (path === '/settings') return saved;
    if (path.startsWith('/debt-plan'))
      return plan(new URLSearchParams(path.split('?')[1]).get('strategy') ?? 'avalanche');
    if (path === '/month-end-debt') return monthEnd();
    if (path === '/mortgages') return { mortgages: [], unassigned_payments: [] };
    if (path === '/homes') return { homes: [], auto_available: false, usage: null };
    if (path.startsWith('/mortgage-payoff')) return { mortgages: [] };
    return {};
  }),
}));

const car = {
  account_id: 'car',
  name: 'Car loan',
  subtype: 'auto',
  balance: 1200,
  interest_rate: 6.9,
  plan_minimum: 300,
};
const card = {
  account_id: 'cc',
  name: 'Rewards Card',
  subtype: null,
  balance: 5000,
  interest_rate: 24.99,
  plan_minimum: 150,
};
let debts = [car, card];
// What GET /api/month-end-debt answers: from the saved plan unless a test sets it.
let monthEndAnswer: MonthEndDebt | null = null;
const monthEnd = (): MonthEndDebt =>
  monthEndAnswer ?? {
    debt:
      saved.debtStrategy === 'snowball'
        ? { account_id: 'car', name: 'Car loan' }
        : { account_id: 'cc', name: 'Rewards Card' },
    left_out: [],
  };
const sim = (order: string[]) => ({
  months: 30,
  debt_free_month: '2029-06',
  never: false,
  monthly_payment: 450,
  total_interest: 1000,
  // Only the debts this test has, in this order.
  order: order
    .filter((id) => debts.some((d) => d.account_id === id))
    .map((id) => ({
      account_id: id,
      name: debts.find((d) => d.account_id === id)!.name,
      paid_off_month: '2028-01',
    })),
  schedule: [
    { month: '2026-12', balance: 6200 },
    { month: '2029-06', balance: 0 },
  ],
});
const plan = (strategy: string) => ({
  debts,
  total: 6200,
  extra: 0,
  strategy,
  plans: {
    avalanche: sim(['cc', 'car', 'home']),
    snowball: sim(['car', 'cc', 'home']),
    minimum: sim(['cc', 'car', 'home']),
  },
  compared_to_minimums: null,
  missing_rates: [],
});

afterEach(cleanup);

beforeEach(() => {
  calls.length = 0;
  saved = { debtStrategy: 'avalanche', debtExtra: 0, debtMinRate: 5 };
  debts = [car, card];
  monthEndAnswer = null;
});

test('payoff order puts extra money on number 1 and names month end’s debt', async () => {
  const { default: Debt } = await import('../../src/screens/Debt.tsx');
  render(<Debt navigate={() => {}} />);
  await screen.findByText('Pay extra here');
  const steps = screen.getAllByRole('listitem').map((li) => li.textContent);
  expect(steps[0]).toMatch(/^1Rewards CardPay extra here/);
  expect(screen.getByText(/toward Rewards Card\./)).toBeTruthy();
});

test('a strategy tap previews without saving until "Save my plan"', async () => {
  const { default: Debt } = await import('../../src/screens/Debt.tsx');
  render(<Debt navigate={() => {}} />);
  await screen.findByText('Pay extra here');
  fireEvent.click(screen.getByRole('button', { name: 'Snowball' }));
  expect(screen.getByRole('button', { name: 'Snowball' }).getAttribute('aria-pressed')).toBe('true');
  await screen.findByText('Save your plan and month end will follow it.');
  await waitFor(() => expect(calls.some((c) => c.path.includes('strategy=snowball'))).toBe(true));
  expect(calls.some((c) => c.method === 'PUT')).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: 'Save my plan' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ debtStrategy: 'snowball', debtExtra: 0 }),
  );
  await screen.findByText('Plan saved. Month end uses it.');
  await screen.findByText(/toward Car loan\./);
});

test('the footer says why month end passes over the debt listed first', async () => {
  saved.debtMinRate = 25;
  monthEndAnswer = {
    debt: { account_id: 'car', name: 'Car loan' },
    left_out: [{ account_id: 'cc', name: 'Rewards Card', reason: 'below_min_rate' }],
  };
  const { default: Debt } = await import('../../src/screens/Debt.tsx');
  render(<Debt navigate={() => {}} />);
  await screen.findByText('Pay extra here');
  expect(screen.getAllByRole('listitem')[0].textContent).toMatch(/^1Rewards CardPay extra here/);
  await screen.findByText(
    'Month end suggests putting part of your leftover toward Car loan. Rewards Card is under 25% APR, so month end leaves it to its minimum.',
  );
});

test('the footer names a mortgage left to its own payoff plan', async () => {
  const home = {
    account_id: 'home',
    name: 'Home',
    subtype: 'mortgage',
    balance: 300000,
    interest_rate: 6.5,
    plan_minimum: 1900,
  };
  debts = [card, home];
  saved.debtMinRate = 30;
  monthEndAnswer = {
    debt: null,
    left_out: [
      { account_id: 'cc', name: 'Rewards Card', reason: 'below_min_rate' },
      { account_id: 'home', name: 'Home', reason: 'own_payoff_plan' },
    ],
  };
  const { default: Debt } = await import('../../src/screens/Debt.tsx');
  render(<Debt navigate={() => {}} />);
  await screen.findByText(
    'Month end doesn’t suggest an extra payment on any of these. Rewards Card is under 30% APR, so month end leaves it to its minimum. Home gets its extra from its payoff plan instead.',
  );
});

test('the hero explains a sooner mortgage only when other debts free up payments for it', async () => {
  const home = {
    account_id: 'home',
    name: 'Home',
    subtype: 'mortgage',
    balance: 300000,
    interest_rate: 6.5,
    plan_minimum: 1900,
  };
  const { default: Debt } = await import('../../src/screens/Debt.tsx');
  debts = [home];
  render(<Debt navigate={() => {}} />);
  await screen.findByText('Pay extra here');
  expect(screen.queryByText(/mortgage finishes sooner here/)).toBeNull();
  cleanup();

  debts = [card, home];
  render(<Debt navigate={() => {}} />);
  await screen.findByText('Pay extra here');
  expect(screen.getByText(/mortgage finishes sooner here/)).toBeTruthy();
});

// Issue #151, finding 17: two fields were both called "Extra each month".
test('the plan says its extra covers every debt, and is separate from a mortgage’s own', async () => {
  const before = debts;
  const { default: Screen } = await import('../../src/screens/Debt.tsx');
  try {
    render(<Screen navigate={() => {}} />);
    await screen.findByLabelText('Extra each month across all your debts');
    expect(screen.queryByText(/separate from any extra/)).toBeNull();
    cleanup();
    debts = [...before, { ...car, account_id: 'home', name: 'Home Loan', subtype: 'mortgage' }];
    render(<Screen navigate={() => {}} />);
    await screen.findByText(/separate from any extra in your mortgage’s own plan above/);
  } finally {
    debts = before;
  }
});
