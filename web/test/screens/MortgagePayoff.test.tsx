import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { api } from '../../src/api/client.ts';
import MortgagePayoffs from '../../src/screens/MortgagePayoff.tsx';

vi.mock('../../src/api/client.ts', () => ({ api: vi.fn() }));
afterEach(cleanup);

const payoff = { payoff_month: '2053-03', total_interest: 1000, schedule: [], years: [] };
const show = (source: string, never = false) => {
  vi.mocked(api).mockResolvedValue({
    mortgages: [
      {
        account_id: 'home',
        name: 'Home Loan',
        source,
        balance: 240000,
        interest_rate: 5.9,
        monthly_payment: 1650,
        payment_from: 'payment_no_escrow',
        missing: [],
        is_preview: false,
        saved_plan: { extra_monthly: 0, extra_annual: 0, annual_month: 12, one_time: [] },
        baseline: payoff,
        with_plan: { ...payoff, never },
        savings: { interest_saved: 0, months_sooner: 0 },
        leftover_idea: null,
      },
    ],
  });
  render(<MortgagePayoffs navigate={() => {}} />);
  return screen.findByText(/Planning with your full/);
};

// Only a mortgage you added yourself has an escrow field to send you to.
test('the escrow note links to the mortgage only when you added it yourself', async () => {
  expect((await show('manual')).querySelector('a')?.getAttribute('href')).toContain('edit=home');
  cleanup();
  const linked = await show('plaid');
  expect(linked.querySelector('a')).toBeNull();
  expect(linked.textContent).toContain('takes longer than this says');
});

test('a loan that never shrinks: the sentence and its link stay in one piece', async () => {
  await show('manual', true);
  const note = screen.getByText(/never shrinks/).closest('.note');
  expect(note?.children).toHaveLength(1); // .note.error lays its children out in columns
});
