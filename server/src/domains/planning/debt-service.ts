// Debt payoff planner. Simulates paying off every card and loan month by month:
// minimums on everything, plus an extra amount aimed at one debt at a time.
//  - Avalanche: highest interest rate first. Pays the least interest.
//  - Snowball: smallest balance first. Clears whole debts soonest.
// When a debt is paid off, its minimum rolls into the extra for the next one.
import { principalAndInterest } from '../accounts/mortgage-service.ts';
import { approxMonthsUntil, shiftMonth, utcToday } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import type { IReadonlyDebtReport } from '../../db/interfaces/debt-report.ts';
import type { DebtRow } from '../../db/types/debt-report.ts';
import type { IReadonlyBudgetSettingsService } from '../budget/interfaces/budget-settings-service.ts';
import type { IReadonlyDebtService } from './interfaces/debt-service.ts';
import type { Debt, DebtPlan, PayoffSimulation } from './types/debt.ts';

const MAX_MONTHS = 600;

export const STRATEGIES = ['avalanche', 'snowball'];

// A minimum payment to plan with when you haven't entered one.
function estimateMinimum(d: Pick<Debt, 'type' | 'balance' | 'interest_rate'>): number {
  const monthlyInterest = (d.balance * (d.interest_rate ?? 0)) / 1200;
  if (d.type === 'credit') return Math.min(d.balance, Math.max(25, Math.ceil(d.balance * 0.01 + monthlyInterest)));
  return Math.min(d.balance, Math.max(25, Math.ceil(d.balance * 0.02)));
}

// Mortgage payments usually include escrow (taxes, insurance), which doesn't
// pay down the loan. Plan with the principal-and-interest part when we can
// work it out: from the payoff date the lender reports, or the escrow you entered.
function mortgageMinimum(a: DebtRow, today: string): number | null {
  const pi = principalAndInterest(a.balance_current, a.interest_rate, approxMonthsUntil(today, a.maturity_date));
  const minPayment = a.min_payment ?? 0;
  const escrow = a.escrow_monthly ?? 0;
  if (pi != null) return minPayment > 0 ? Math.min(pi, minPayment) : pi;
  if (minPayment > 0 && escrow > 0 && minPayment > escrow) return minPayment - escrow;
  return null;
}

/** One debt as the simulation pays it down. */
type SimulatedDebt = {
  account_id: string;
  name: string;
  balance: number;
  rate: number;
  min: number;
  interest: number;
  paid_off_month: string | null;
};

/** What the strategies sort debts by. */
type Ranked = { balance: number; rate: number };

function orderFor(strategy: string): (a: Ranked, b: Ranked) => number {
  if (strategy === 'snowball') return (a, b) => a.balance - b.balance || b.rate - a.rate;
  return (a, b) => b.rate - a.rate || a.balance - b.balance;
}

/**
 * Simulate paying off `debts` with `extra` on top of the minimums each month.
 * strategy 'minimum' pays only each debt's own minimum (no extra, no rollover),
 * as a baseline to compare against.
 */
export function simulate(
  debts: Pick<Debt, 'account_id' | 'name' | 'balance' | 'interest_rate' | 'plan_minimum'>[],
  { extra = 0, strategy = 'avalanche', startMonth }: { extra?: number; strategy?: string; startMonth: string },
): PayoffSimulation {
  const state = debts.map((d): SimulatedDebt => ({
    account_id: d.account_id,
    name: d.name,
    balance: d.balance,
    rate: d.interest_rate ?? 0,
    min: d.plan_minimum,
    interest: 0,
    paid_off_month: null,
  }));
  const budget = strategy === 'minimum' ? 0 : extra + state.reduce((s, d) => s + d.min, 0);
  const compare = orderFor(strategy);
  // The order extra money goes to the debts, fixed by today's balances and rates.
  const ranked = [...state].sort(compare);
  const schedule = [{ month: startMonth, balance: round2(state.reduce((s, d) => s + d.balance, 0)) }];
  let month = startMonth;
  let totalInterest = 0;
  let stuck = false;

  for (let i = 1; i <= MAX_MONTHS && state.some((d) => d.balance > 0.005); i++) {
    month = shiftMonth(startMonth, i);
    const before = state.reduce((s, d) => s + d.balance, 0);
    for (const d of state) {
      if (d.balance <= 0) continue;
      const interest = (d.balance * d.rate) / 1200;
      d.balance += interest;
      d.interest += interest;
      totalInterest += interest;
    }
    let pool = budget;
    for (const d of state) {
      if (d.balance <= 0) continue;
      const pay = Math.min(d.balance, d.min);
      d.balance -= pay;
      pool -= pay;
    }
    if (strategy !== 'minimum') {
      // Today's order, not this month's balances, so the debt listed first is the one paid extra.
      for (const d of ranked) {
        if (pool <= 0) break;
        if (d.balance <= 0) continue;
        const pay = Math.min(d.balance, pool);
        d.balance -= pay;
        pool -= pay;
      }
    }
    for (const d of state) {
      if (d.balance <= 0.005 && d.paid_off_month === null) {
        d.balance = 0;
        d.paid_off_month = month;
      }
    }
    const after = state.reduce((s, d) => s + d.balance, 0);
    schedule.push({ month, balance: round2(after) });
    // Payments that don't cover the interest never finish.
    if (after >= before - 0.005) {
      stuck = true;
      break;
    }
  }

  const done = state.every((d) => d.balance <= 0.005);
  const months = done ? schedule.length - 1 : null;
  return {
    strategy,
    monthly_payment: round2(strategy === 'minimum' ? state.reduce((s, d) => s + d.min, 0) : budget),
    months,
    debt_free_month: done ? month : null,
    never: !done && (stuck || schedule.length > MAX_MONTHS),
    total_interest: round2(totalInterest),
    order: ranked.map((d) => ({
      account_id: d.account_id,
      name: d.name,
      paid_off_month: d.paid_off_month,
      interest: round2(d.interest),
    })),
    schedule,
  };
}

// The debt that should get extra money first under a strategy.
export function focusDebt<D extends Pick<Debt, 'balance' | 'interest_rate'>>(
  debts: D[],
  strategy: string,
): (D & { rate: number }) | null {
  const compare = orderFor(strategy);
  return [...debts].map((d) => ({ ...d, rate: d.interest_rate ?? 0 })).sort(compare)[0] ?? null;
}

export class DebtService implements IReadonlyDebtService {
  #debtReport: IReadonlyDebtReport;
  #budgetSettingsService: IReadonlyBudgetSettingsService;

  constructor({
    debtReport,
    budgetSettingsService,
  }: {
    debtReport: IReadonlyDebtReport;
    budgetSettingsService: IReadonlyBudgetSettingsService;
  }) {
    this.#debtReport = debtReport;
    this.#budgetSettingsService = budgetSettingsService;
  }

  getDebts(today = utcToday()): Debt[] {
    return this.#debtReport.getDebtsByName().map((a) => {
      const balance = round2(a.balance_current);
      const minPayment = a.min_payment ?? 0;
      const mortgagePI = a.subtype === 'mortgage' ? mortgageMinimum(a, today) : null;
      const minPaymentEstimated = !(minPayment > 0) && mortgagePI == null;
      const d: Debt = {
        account_id: a.account_id,
        name: a.name,
        type: a.type,
        subtype: a.subtype,
        institution: a.institution_name,
        manual: a.item_kind === 'manual',
        balance,
        interest_rate: a.interest_rate,
        min_payment: a.min_payment,
        next_payment_due: a.next_payment_due,
        from_lender: a.terms_source === 'plaid',
        min_payment_estimated: minPaymentEstimated,
        plan_minimum:
          mortgagePI != null
            ? round2(Math.min(mortgagePI, balance))
            : minPaymentEstimated
              ? estimateMinimum({ type: a.type, balance, interest_rate: a.interest_rate })
              : Math.min(minPayment, balance),
      };
      if (mortgagePI != null) d.excludes_escrow = true;
      return d;
    });
  }

  getDebtPlan(today: string, { extra, strategy }: { extra?: number | string; strategy?: string } = {}): DebtPlan {
    const settings = this.#budgetSettingsService.getBudgetSettings();
    const debts = this.getDebts(today);
    const useExtra = Math.max(0, Number(extra ?? settings.debtExtra) || 0);
    const chosen = strategy !== undefined && STRATEGIES.includes(strategy) ? strategy : settings.debtStrategy;
    const startMonth = today.slice(0, 7);
    if (debts.length === 0) {
      return { debts, extra: useExtra, strategy: chosen, plans: null, missing_rates: [] };
    }
    const plans = {
      avalanche: simulate(debts, { extra: useExtra, strategy: 'avalanche', startMonth }),
      snowball: simulate(debts, { extra: useExtra, strategy: 'snowball', startMonth }),
      minimum: simulate(debts, { extra: 0, strategy: 'minimum', startMonth }),
    };
    // The saved strategy is one of STRATEGIES too (SETTING_CHOICES).
    const plan = chosen === 'snowball' ? plans.snowball : plans.avalanche;
    const base = plans.minimum;
    return {
      debts,
      total: round2(debts.reduce((s, d) => s + d.balance, 0)),
      extra: useExtra,
      strategy: chosen,
      focus: focusDebt(debts, chosen),
      plans,
      compared_to_minimums:
        plan.months === null
          ? null
          : base.months === null
            ? { minimums_never_finish: true }
            : {
                months_sooner: base.months - plan.months,
                interest_saved: round2(base.total_interest - plan.total_interest),
              },
      missing_rates: debts.filter((d) => d.interest_rate == null).map((d) => d.name),
    };
  }
}
