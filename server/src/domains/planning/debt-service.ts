// Debt payoff planner. Simulates paying off every card and loan month by month:
// minimums on everything, plus an extra amount aimed at one debt at a time.
//  - Avalanche: highest interest rate first. Pays the least interest.
//  - Snowball: smallest balance first. Clears whole debts soonest.
// When a debt is paid off, its minimum rolls into the extra for the next one.
import { principalAndInterest, monthsUntil } from '../accounts/mortgage-service.ts';
import { shiftMonth } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import type { IReadonlyDebtReport } from '../../db/interfaces/debt-report.ts';
import type { IReadonlyBudgetSettingsService } from '../budget/interfaces/budget-settings-service.ts';
import type { IReadonlyDebtService } from './interfaces/debt-service.ts';
import type { Debt, DebtPlan } from './types/debt.ts';

const MAX_MONTHS = 600;

export const STRATEGIES = ['avalanche', 'snowball'];

// A minimum payment to plan with when you haven't entered one.
function estimateMinimum(d) {
  const monthlyInterest = (d.balance * (d.interest_rate ?? 0)) / 1200;
  if (d.type === 'credit') return Math.min(d.balance, Math.max(25, Math.ceil(d.balance * 0.01 + monthlyInterest)));
  return Math.min(d.balance, Math.max(25, Math.ceil(d.balance * 0.02)));
}

// Mortgage payments usually include escrow (taxes, insurance), which doesn't
// pay down the loan. Plan with the principal-and-interest part when we can
// work it out: from the payoff date the lender reports, or the escrow you entered.
function mortgageMinimum(a, today) {
  const pi = principalAndInterest(a.balance_current, a.interest_rate, monthsUntil(today, a.maturity_date));
  if (pi != null) return a.min_payment > 0 ? Math.min(pi, a.min_payment) : pi;
  if (a.min_payment > 0 && a.escrow_monthly > 0 && a.min_payment > a.escrow_monthly)
    return a.min_payment - a.escrow_monthly;
  return null;
}

function orderFor(strategy) {
  if (strategy === 'snowball') return (a, b) => a.balance - b.balance || b.rate - a.rate;
  return (a, b) => b.rate - a.rate || a.balance - b.balance;
}

/**
 * Simulate paying off `debts` with `extra` on top of the minimums each month.
 * strategy 'minimum' pays only each debt's own minimum (no extra, no rollover),
 * as a baseline to compare against.
 */
export function simulate(debts, { extra = 0, strategy = 'avalanche', startMonth }) {
  const state = debts.map((d) => ({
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
      for (const d of state.filter((x) => x.balance > 0).sort(compare)) {
        if (pool <= 0) break;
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
    order: [...state]
      .sort((a, b) => (a.paid_off_month ?? '9999').localeCompare(b.paid_off_month ?? '9999'))
      .map((d) => ({
        account_id: d.account_id,
        name: d.name,
        paid_off_month: d.paid_off_month,
        interest: round2(d.interest),
      })),
    schedule,
  };
}

// The debt that should get extra money first under a strategy.
export function focusDebt(debts, strategy) {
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

  getDebts(today = new Date().toISOString().slice(0, 10)): Debt[] {
    return this.#debtReport.getDebtsByName().map((a) => {
      const d: Debt = {
        account_id: a.account_id,
        name: a.name,
        type: a.type,
        subtype: a.subtype,
        institution: a.institution_name,
        manual: a.item_kind === 'manual',
        balance: round2(a.balance_current),
        interest_rate: a.interest_rate,
        min_payment: a.min_payment,
        next_payment_due: a.next_payment_due,
        from_lender: a.terms_source === 'plaid',
      };
      const mortgagePI = a.subtype === 'mortgage' ? mortgageMinimum(a, today) : null;
      d.min_payment_estimated = !(a.min_payment > 0) && mortgagePI == null;
      d.plan_minimum =
        mortgagePI != null
          ? round2(Math.min(mortgagePI, d.balance))
          : d.min_payment_estimated
            ? estimateMinimum(d)
            : Math.min(a.min_payment, d.balance);
      if (mortgagePI != null) d.excludes_escrow = true;
      return d;
    });
  }

  getDebtPlan(today, { extra, strategy }: { extra?: number | string; strategy?: string } = {}): DebtPlan {
    const settings = this.#budgetSettingsService.getBudgetSettings();
    const debts = this.getDebts(today);
    const useExtra = Math.max(0, Number(extra ?? settings.debtExtra) || 0);
    const chosen = STRATEGIES.includes(strategy) ? strategy : settings.debtStrategy;
    const startMonth = today.slice(0, 7);
    if (debts.length === 0) {
      return { debts, extra: useExtra, strategy: chosen, plans: null, missing_rates: [] };
    }
    const plans = {
      avalanche: simulate(debts, { extra: useExtra, strategy: 'avalanche', startMonth }),
      snowball: simulate(debts, { extra: useExtra, strategy: 'snowball', startMonth }),
      minimum: simulate(debts, { extra: 0, strategy: 'minimum', startMonth }),
    };
    const plan = plans[chosen];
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
