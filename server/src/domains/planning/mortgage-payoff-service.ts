// Mortgage payoff planner. Takes a mortgage's balance, rate and monthly
// principal and interest, and works out the payoff date and total interest:
// on the regular schedule, and with extra payments on top (every month, once
// a year, or one-time lump sums). Extra payments go straight to principal.
//
// The plan you save also feeds month end: its extra monthly payment (and the
// annual or one-time ones when they come due) shows up as a suggestion
// (getPlannedMortgageExtras in domains/budget/allocation-service.ts).
import { isMortgage } from '../accounts/mortgage-service.ts';
import { badRequest } from '../../utils/http-errors.ts';
import { shiftMonth, monthsBetween, monthNumber } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import type { IReadonlyAccountStore } from '../../db/interfaces/account-store.ts';
import type { IMortgagePlanStore } from '../../db/interfaces/mortgage-plan-store.ts';
import type { IReadonlyMortgageService } from '../accounts/interfaces/mortgage-service.ts';
import type { IReadonlyBudgetService } from '../budget/interfaces/budget-service.ts';
import type { IReadonlyBudgetSettingsService } from '../budget/interfaces/budget-settings-service.ts';
import type { BudgetSettings } from '../budget/types/budget-settings.ts';
import type { MortgageView } from '../accounts/types/mortgage.ts';
import type { IMortgagePayoffService } from './interfaces/mortgage-payoff-service.ts';
import type {
  Amortized,
  LoanTerms,
  MortgagePlan,
  PlanInput,
  PayoffPlan,
  MortgagePayoff,
  Savings,
} from './types/mortgage-payoff.ts';

const MAX_MONTHS = 720;
const MAX_ONE_TIME = 12;

/**
 * Pay a loan down month by month. The first payment is the month after
 * `startMonth`. Returns null when there's nothing to plan.
 */
export function amortize({
  balance,
  rate,
  payment,
  startMonth,
  extraMonthly = 0,
  extraAnnual = 0,
  annualMonth = 12,
  oneTime = [],
}: LoanTerms): Amortized | null {
  if (!(balance > 0) || !(payment > 0)) return null;
  const r = (rate ?? 0) / 1200;
  const lumps = new Map<string, number>();
  for (const o of oneTime) lumps.set(o.month, (lumps.get(o.month) ?? 0) + o.amount);

  let bal = balance;
  let totalInterest = 0;
  let totalExtra = 0;
  let month = startMonth;
  let year: Amortized['years'][number] | null = null;
  const years: Amortized['years'] = [];
  const schedule = [{ month: startMonth, balance: round2(bal) }];

  for (let i = 1; i <= MAX_MONTHS && bal > 0.005; i++) {
    month = shiftMonth(startMonth, i);
    const interest = bal * r;
    const extra = extraMonthly + (monthNumber(month) === annualMonth ? extraAnnual : 0) + (lumps.get(month) ?? 0);
    const due = bal + interest;
    const paid = Math.min(due, payment + extra);
    // Payments that don't cover the interest never finish.
    if (paid <= interest + 0.005) {
      return {
        months: null,
        payoff_month: null,
        never: true,
        total_interest: null,
        total_extra: null,
        schedule,
        years,
      };
    }
    let principal = paid - interest;
    // Lenders round the payment to the cent and settle the last few dollars
    // with the final one, so a crumb left over doesn't add a whole month.
    if (bal - principal > 0 && bal - principal < payment * 0.01) principal = bal;
    totalExtra += Math.max(0, paid - Math.min(due, payment));
    totalInterest += interest;
    bal = Math.max(0, bal - principal);

    const y = month.slice(0, 4);
    if (year === null || year.year !== y) {
      year = { year: y, principal: 0, interest: 0, balance: 0 };
      years.push(year);
    }
    year.principal += principal;
    year.interest += interest;
    year.balance = bal;
    if (monthNumber(month) === 12 || bal <= 0.005) schedule.push({ month, balance: round2(bal) });
  }
  const done = bal <= 0.005;
  return {
    months: done ? monthsBetween(startMonth, month) : null,
    payoff_month: done ? month : null,
    never: !done,
    total_interest: round2(totalInterest),
    total_extra: round2(totalExtra),
    schedule,
    years: years.map((y) => ({
      year: y.year,
      principal: round2(y.principal),
      interest: round2(y.interest),
      balance: round2(y.balance),
    })),
  };
}

// ---- Your saved plan ---------------------------------------------------------

const EMPTY_PLAN: MortgagePlan = { extra_monthly: 0, extra_annual: 0, annual_month: 12, one_time: [] };

/** Check and tidy plan input. Anything left out keeps `base`'s value. */
export function cleanPlan(input: PlanInput = {}, base: MortgagePlan = EMPTY_PLAN): MortgagePlan {
  const money = (v: unknown, name: string): number | undefined => {
    if (v === undefined) return undefined;
    const n = v === '' || v === null ? 0 : Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw badRequest(`${name} must be 0 or more`);
    return round2(n);
  };
  const plan = { ...base };
  const monthly = money(input.extra_monthly, 'Extra each month');
  if (monthly !== undefined) plan.extra_monthly = monthly;
  const annual = money(input.extra_annual, 'Extra once a year');
  if (annual !== undefined) plan.extra_annual = annual;
  if (input.annual_month !== undefined) {
    const m = Number(input.annual_month);
    if (!Number.isInteger(m) || m < 1 || m > 12) throw badRequest('The yearly payment month must be 1 to 12');
    plan.annual_month = m;
  }
  if (input.one_time !== undefined) {
    let list = input.one_time;
    if (typeof list === 'string') {
      try {
        list = JSON.parse(list);
      } catch {
        throw badRequest('One-time payments must be a list');
      }
    }
    if (!Array.isArray(list)) throw badRequest('One-time payments must be a list');
    if (list.length > MAX_ONE_TIME) throw badRequest(`At most ${MAX_ONE_TIME} one-time payments`);
    plan.one_time = list
      .map((o) => {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(o?.month)))
          throw badRequest('Each one-time payment needs a month (YYYY-MM)');
        const amount = money(o.amount, 'A one-time payment');
        if (amount === undefined || !(amount > 0)) throw badRequest('Each one-time payment must be more than 0');
        return { month: o.month, amount };
      })
      .sort((a, b) => a.month.localeCompare(b.month));
  }
  return plan;
}

// ---- What the Debt tab shows -------------------------------------------------

/**
 * The monthly payment that actually pays down the loan. Escrow (taxes and
 * insurance) doesn't, so it's left out when we know it.
 */
function paymentFor(m: MortgageView): { amount: number; from: string } | null {
  const payment = m.monthly_payment ?? 0;
  const escrow = m.escrow_monthly ?? 0;
  const principalAndInterest = m.principal_and_interest ?? 0;
  if (payment > 0 && escrow > 0 && payment > escrow) {
    return { amount: round2(payment - escrow), from: 'payment_less_escrow' };
  }
  if (principalAndInterest > 0) return { amount: principalAndInterest, from: 'schedule' };
  if (payment > 0) return { amount: payment, from: 'payment_no_escrow' };
  return null;
}

// A schedule that finishes (months set) always has its total interest.
const compare = (base: Amortized | null | undefined, plan: Amortized | null | undefined): Savings =>
  base && plan && base.months != null && plan.months != null
    ? {
        months_sooner: base.months - plan.months,
        interest_saved: round2((base.total_interest ?? 0) - (plan.total_interest ?? 0)),
      }
    : null;

export class MortgagePayoffService implements IMortgagePayoffService {
  #mortgagePlanStore: IMortgagePlanStore;
  #readonlyAccountStore: IReadonlyAccountStore;
  #mortgageService: IReadonlyMortgageService;
  #budgetService: IReadonlyBudgetService;
  #budgetSettingsService: IReadonlyBudgetSettingsService;

  constructor({
    mortgagePlanStore,
    readonlyAccountStore,
    mortgageService,
    budgetService,
    budgetSettingsService,
  }: {
    mortgagePlanStore: IMortgagePlanStore;
    readonlyAccountStore: IReadonlyAccountStore;
    mortgageService: IReadonlyMortgageService;
    budgetService: IReadonlyBudgetService;
    budgetSettingsService: IReadonlyBudgetSettingsService;
  }) {
    this.#mortgagePlanStore = mortgagePlanStore;
    this.#readonlyAccountStore = readonlyAccountStore;
    this.#mortgageService = mortgageService;
    this.#budgetService = budgetService;
    this.#budgetSettingsService = budgetSettingsService;
  }

  // ---- Your saved plan ---------------------------------------------------------

  getMortgagePlan(accountId: string): MortgagePlan {
    const row = this.#mortgagePlanStore.getMortgagePlan(accountId);
    if (!row) return { ...EMPTY_PLAN };
    return {
      extra_monthly: row.extra_monthly,
      extra_annual: row.extra_annual,
      annual_month: row.annual_month,
      one_time: JSON.parse(row.one_time || '[]'),
    };
  }

  saveMortgagePlan(accountId: string, input: PlanInput): MortgagePlan | null {
    const account = this.#readonlyAccountStore.getAccountById(accountId);
    if (!account || !isMortgage(account)) return null;
    const plan = cleanPlan(input, this.getMortgagePlan(accountId));
    this.#mortgagePlanStore.upsertMortgagePlan(accountId, {
      extra_monthly: plan.extra_monthly,
      extra_annual: plan.extra_annual,
      annual_month: plan.annual_month,
      one_time: JSON.stringify(plan.one_time),
    });
    return plan;
  }

  // ---- What the Debt tab shows -------------------------------------------------

  // Average leftover over the last 3 finished months that had any activity.
  #getTypicalLeftover(month: string): number {
    const values: number[] = [];
    const budget = this.#budgetService;
    for (let i = 1; i <= 3; i++) {
      const s = budget.getMonthSummary(shiftMonth(month, -i));
      if (s.income > 0 || s.spent > 0) values.push(s.leftover);
    }
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  }

  #getPayoffPlan(
    m: MortgageView,
    startMonth: string,
    overrides: PlanInput | null | undefined,
    settings: BudgetSettings,
    leftover: number,
  ): PayoffPlan {
    const pay = paymentFor(m);
    const saved = this.getMortgagePlan(m.account_id);
    const plan = overrides ? cleanPlan(overrides, saved) : saved;
    const missing: string[] = [];
    if (m.interest_rate == null) missing.push('rate');
    if (!pay) missing.push('payment');
    const out: PayoffPlan = {
      account_id: m.account_id,
      name: m.name,
      source: m.source,
      balance: m.balance,
      interest_rate: m.interest_rate,
      monthly_payment: m.monthly_payment,
      escrow_monthly: m.escrow_monthly,
      principal_and_interest: pay?.amount ?? null,
      payment_from: pay?.from ?? null,
      saved_plan: saved,
      plan,
      is_preview: Boolean(overrides),
      missing,
    };
    if (missing.length || !pay) return out;

    const loan: LoanTerms = { balance: m.balance, rate: m.interest_rate, payment: pay.amount, startMonth };
    out.baseline = amortize(loan);
    out.with_plan = amortize({
      ...loan,
      extraMonthly: plan.extra_monthly,
      extraAnnual: plan.extra_annual,
      annualMonth: plan.annual_month,
      oneTime: plan.one_time,
    });
    out.savings = compare(out.baseline, out.with_plan);
    out.has_extra = plan.extra_monthly > 0 || plan.extra_annual > 0 || plan.one_time.length > 0;

    // What part of your usual month-end leftover would do, on top of the plan.
    const share = Math.floor(Math.max(0, leftover) * settings.debtShare);
    if (share > 0) {
      const scenario = amortize({
        ...loan,
        extraMonthly: plan.extra_monthly + share,
        extraAnnual: plan.extra_annual,
        annualMonth: plan.annual_month,
        oneTime: plan.one_time,
      });
      out.leftover_idea = {
        typical_leftover: Math.round(leftover),
        share_percent: Math.round(settings.debtShare * 100),
        amount: share,
        payoff_month: scenario?.payoff_month ?? null,
        ...compare(out.with_plan, scenario),
      };
    }
    return out;
  }

  getMortgagePayoff(
    today: string,
    { accountId, overrides }: { accountId?: string; overrides?: PlanInput | null } = {},
  ): MortgagePayoff {
    const startMonth = today.slice(0, 7);
    const settings = this.#budgetSettingsService.getBudgetSettings();
    const leftover = this.#getTypicalLeftover(startMonth);
    const mortgages = this.#mortgageService.getMortgageSummary(today).mortgages.filter((m) => m.balance > 0);
    return {
      start_month: startMonth,
      mortgages: mortgages.map((m) =>
        this.#getPayoffPlan(m, startMonth, m.account_id === accountId ? overrides : null, settings, leftover),
      ),
    };
  }
}
