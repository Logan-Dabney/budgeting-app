import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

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
    if (path === '/mortgages') return { mortgages: [], unassigned_payments: [] };
    if (path === '/homes') return { homes: [], auto_available: false, usage: null };
    if (path.startsWith('/mortgage-payoff')) return { mortgages: [] };
    return {};
  }),
}));

const debts = [
  { account_id: 'car', name: 'Car loan', subtype: 'auto', balance: 1200, interest_rate: 6.9, plan_minimum: 300 },
  { account_id: 'cc', name: 'Rewards Card', subtype: null, balance: 5000, interest_rate: 24.99, plan_minimum: 150 },
];
const sim = (order: string[]) => ({
  months: 30,
  debt_free_month: '2029-06',
  never: false,
  monthly_payment: 450,
  total_interest: 1000,
  order: order.map((id) => ({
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
  plans: { avalanche: sim(['cc', 'car']), snowball: sim(['car', 'cc']), minimum: sim(['cc', 'car']) },
  compared_to_minimums: null,
  missing_rates: [],
  // From the saved plan, as the server works it out.
  month_end_debt:
    saved.debtStrategy === 'snowball'
      ? { account_id: 'car', name: 'Car loan' }
      : { account_id: 'cc', name: 'Rewards Card' },
});

afterEach(cleanup);

beforeEach(() => {
  calls.length = 0;
  saved = { debtStrategy: 'avalanche', debtExtra: 0, debtMinRate: 5 };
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
