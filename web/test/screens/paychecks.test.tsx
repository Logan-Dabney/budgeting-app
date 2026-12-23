import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api } from '../../src/api/client.ts';
import Paychecks from '../../src/screens/Paychecks.tsx';
import type { PaycheckPeriod, PaycheckPlan } from '../../../shared/types/paycheck-plan.ts';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.mocked(api).mockReset();
});

const period = (values: Partial<PaycheckPeriod>): PaycheckPeriod => ({
  from: '2026-12-16',
  to: '2027-01-01',
  balance: 0,
  income: [],
  kept_before: 0,
  bills: [],
  bills_total: 0,
  everyday: 0,
  cushion: 0,
  set_aside: 0,
  funds: 0,
  keep: 0,
  keep_for: null,
  short: 0,
  left: 0,
  ...values,
});
const bill = (name: string, amount: number) => ({
  name,
  amount,
  date: '2027-01-05',
  type: 'bill' as const,
  late: false,
});
const plan = (values: Partial<PaycheckPlan> = {}): PaycheckPlan => ({
  today: '2026-12-16',
  accounts: ['Checking'],
  has_paydays: true,
  periods: [period({ balance: 1000.4, everyday: 299.7, cushion: 100, left: 600.7 })],
  daily_spend: 18.73,
  shortage: null,
  shortage_before_payday: null,
  awaited: [],
  set_aside: { funds: 0, rollover: 0, missing: 0 },
  fund_money: { place: 'savings', balance: 0 },
  cards: { owed: 0, usual_payment: 0 },
  ...values,
});
const card = (title: string) => {
  const section = screen.getByRole('heading', { name: title }).closest('section');
  if (!section) throw new Error(`No card ${title}`);
  return within(section);
};
const show = async (value: PaycheckPlan) => {
  vi.mocked(api).mockResolvedValue(value);
  render(<Paychecks />);
  await screen.findByText(/It’s an estimate/);
};

test('the rows of a card add up in whole dollars', async () => {
  await show(plan());
  const now = card('Now until Jan 1');
  now.getByText('16 days');
  now.getByText('$1,000');
  // 1,000 − 299 − 100 = 601, though everyday spending alone rounds to 300.
  now.getByText('−$299');
  now.getByText('$601');
});

test('without everyday spending there is no row for it, and what is left takes the cents', async () => {
  await show(
    plan({ periods: [period({ balance: 1158.4, bills: [bill('Rent', 516.6)], bills_total: 516.6, left: 641.8 })] }),
  );
  const now = card('Now until Jan 1');
  now.getByText('$641');
  expect(now.queryByText('Everyday spending')).toBeNull();
});

test('a paycheck names its two biggest bills, lists them all, and says what it keeps and for what', async () => {
  await show(
    plan({
      periods: [
        period({}),
        period({
          from: '2027-01-01',
          to: '2027-01-15',
          income: [{ name: 'ACME', amount: 2000, date: '2027-01-01' }],
          bills: [bill('Gym', 25), bill('Car', 385), bill('Prime', 139), bill('Phone', 65)],
          bills_total: 614,
          keep: 605,
          keep_for: { name: 'Mortgage', date: '2027-02-01' },
          left: 781,
        }),
      ],
    }),
  );
  const paycheck = card('Jan 1 paycheck');
  paycheck.getByText('until Jan 15');
  paycheck.getByText('+$2,000');
  paycheck.getByText('Car $385, Prime $139 and 2 more');
  paycheck.getByText('See all 4 bills');
  paycheck.getByText('Mortgage, due Feb 1');
  paycheck.getByText('$781');
});

test('a shortage, late pay and what is owed on cards are said', async () => {
  await show(
    plan({
      periods: [period({ balance: 600, bills: [bill('Rent', 950)], bills_total: 950, cushion: 100, short: 450 })],
      shortage: { amount: 450, date: '2026-12-20', bill: { name: 'Rent', amount: 950, date: '2026-12-20' } },
      awaited: [{ name: 'ACME', amount: 2000, date: '2026-12-15' }],
      set_aside: { funds: 300, rollover: 0, missing: 300 },
      cards: { owed: 2861, usual_payment: 600 },
    }),
  );
  screen.getByText('Checking could be $450 short by Dec 20.');
  screen.getByText(/ACME \(\$2,000\) was expected Dec 15 and isn’t in yet, so the numbers below leave it out/);
  screen.getByText(/You owe \$2,861 on cards\. This counts your usual \$600 payment\./);
  screen.getByText(/Moving about \$450 into checking first would cover it and keep your \$100 there\./);
  expect(screen.queryByText(/you’ve set aside\./)).toBeNull();
  const now = card('Now until Jan 1');
  now.getByText('Short by');
  now.getByText('$450');
});

test('asks where sinking-fund money is, once, and it can be changed later', async () => {
  let place: PaycheckPlan['fund_money']['place'] = 'ask';
  vi.mocked(api).mockImplementation(async (path, options) => {
    if (path === '/settings') {
      expect(options).toEqual({ method: 'PUT', body: { fundMoneyPlace: 'checking' } });
      place = 'checking';
      return {};
    }
    return plan({ fund_money: { place, balance: 1226 }, set_aside: { funds: 1226, rollover: 0, missing: 700 } });
  });
  render(<Paychecks />);
  await screen.findByText('Where is your sinking-fund money?');
  // No warning about an answer not given yet.
  expect(screen.queryByText(/you’ve set aside\./)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'In checking' }));
  await waitFor(() => expect(screen.queryByText('Where is your sinking-fund money?')).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Now until Jan 1' }));
  expect(screen.getByRole('status').textContent).toContain('Saved. Sinking-fund money counts as kept in checking.');
  screen.getByText(/checking will be \$700 short of the \$1,226 you’ve set aside/);

  fireEvent.click(screen.getByRole('button', { name: 'Change where it’s kept' }));
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Where is your sinking-fund money?' }));
  expect(screen.getByRole('button', { name: /In checking/ }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByText('Where is your sinking-fund money?')).toBeNull();
});

test('without a checking account it links to adding one, and without a payday it shows two weeks', async () => {
  vi.mocked(api).mockResolvedValue(plan({ accounts: [], periods: [] }));
  render(<Paychecks />);
  const link = await screen.findByRole('link', { name: 'Add accounts' });
  expect(link.getAttribute('href')).toBe('#/settings/accounts?from=insights&back=bills');
  cleanup();
  await show(plan({ has_paydays: false }));
  screen.getByRole('heading', { name: 'Next 2 weeks' });
  screen.getByText(/No regular paycheck found yet/);
});
