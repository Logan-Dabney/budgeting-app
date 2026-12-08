// Retirement projection: when could you stop working?
//
// Starts from what you have invested today, adds what you actually save each
// month (from your real income and spending), grows it at the return you pick,
// and works out:
//   - your FI number: what you need invested so a safe withdrawal rate covers
//     the spending you want (minus Social Security or a pension),
//   - the age your money first reaches that number,
//   - whether retiring at your target age lasts until the end age, and
//   - what you'd need to save each month to retire at your target age.
//
// Everything is in today's dollars: growth uses the real return (return minus
// inflation), and your monthly savings and spending keep pace with inflation.
// This is an estimate to plan with, not financial advice.
import { badRequest } from '../../utils/http-errors.ts';
import { shiftMonth } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import type { IRetirementPlanStore } from '../../db/interfaces/retirement-plan-store.ts';
import type { IReadonlyNetWorthService } from '../insights/interfaces/net-worth-service.ts';
import type { IReadonlyBudgetService } from '../budget/interfaces/budget-service.ts';
import type { IRetirementService } from './interfaces/retirement-service.ts';
import type { MonthSummary } from '../budget/types/budget.ts';
import type {
  RetirementPlan,
  SavingsHistory,
  RetirementActuals,
  RetirementSummary,
  SimulationInput,
  Simulation,
  ProjectionInputs,
  RetirementProjection,
} from './types/retirement.ts';

const round0 = (n: number): number => Math.round(n);
const MAX_AGE = 110;

export const PLAN_DEFAULTS: RetirementPlan = {
  birth_year: null, // asked for in the app; age 30 is assumed until then
  retire_age: 60,
  end_age: 95, // plan for the money to last this long
  return_pct: 7, // yearly, before inflation
  inflation_pct: 3,
  withdrawal_pct: 4,
  annual_spending: null, // in retirement, today's dollars; null = what you spend now
  monthly_savings: null, // null = what you actually save now
  other_income: 0, // yearly Social Security or pension, today's dollars
  other_income_age: 67,
  include_home: false, // count home equity (as if you downsize when you retire)
  include_cash: false, // count cash savings above three months of spending
};

/** The plan's number fields; the others are yes or no. */
type PlanNumberKey = Exclude<keyof RetirementPlan, 'include_home' | 'include_cash'>;
/** Number fields that may be left empty (null): their default is null. */
type PlanNullableKey = 'birth_year' | 'annual_spending' | 'monthly_savings';

const isNullable = (key: PlanNumberKey): key is PlanNullableKey => PLAN_DEFAULTS[key] === null;

// The number fields and their limits, in the plan's order, so the first bad field is the one reported.
const LIMITS: [key: PlanNumberKey, min: number, max: number][] = [
  ['birth_year', 1920, 2015],
  ['retire_age', 30, 85],
  ['end_age', 60, 110],
  ['return_pct', -5, 20],
  ['inflation_pct', 0, 15],
  ['withdrawal_pct', 1, 10],
  ['annual_spending', 0, 10_000_000],
  ['monthly_savings', -1_000_000, 1_000_000],
  ['other_income', 0, 1_000_000],
  ['other_income_age', 50, 80],
];

/** Check and tidy plan input. Anything left out keeps `base`'s value. */
export function cleanPlan(input: Record<string, unknown> = {}, base: RetirementPlan = PLAN_DEFAULTS): RetirementPlan {
  const plan: RetirementPlan = { ...PLAN_DEFAULTS, ...base };
  for (const [key, min, max] of LIMITS) {
    const v = input[key];
    if (v === undefined) continue;
    if (v === null || v === '') {
      if (isNullable(key)) {
        plan[key] = null;
        continue;
      }
      throw badRequest(`${key} is required`);
    }
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) throw badRequest(`${key} must be between ${min} and ${max}`);
    plan[key] = key === 'birth_year' || key.endsWith('_age') ? Math.round(n) : round2(n);
  }
  for (const key of ['include_home', 'include_cash'] as const) {
    const v = input[key];
    if (v !== undefined) plan[key] = v === true || v === 'true' || v === 1 || v === '1';
  }
  if (plan.end_age <= plan.retire_age) throw badRequest('The end age must be after the retirement age');
  return plan;
}

// ---- The projection (pure) ----------------------------------------------------

export const realReturn = (returnPct: number, inflationPct: number): number =>
  (1 + returnPct / 100) / (1 + inflationPct / 100) - 1;

/**
 * Grow the portfolio year by year from `age` to `endAge`, saving until
 * `retireAge` and then withdrawing what spending needs beyond other income.
 * Monthly steps; one point per birthday. Returns the points and the age the
 * money runs out (null if it lasts).
 */
export function simulate({
  age,
  start,
  monthlySavings,
  retireAge,
  endAge,
  realRate,
  spending,
  otherIncome = 0,
  otherIncomeAge = 67,
  homeEquity = 0,
}: SimulationInput): Simulation {
  const r = Math.pow(1 + realRate, 1 / 12) - 1;
  let bal = start;
  let depletedAge: number | null = null;
  const points = [{ age, balance: round0(bal) }];
  for (let a = age; a < endAge; a++) {
    if (a === retireAge) bal += homeEquity;
    for (let m = 0; m < 12; m++) {
      bal *= 1 + r;
      if (a < retireAge) bal += monthlySavings;
      else {
        const need = (spending - (a >= otherIncomeAge ? otherIncome : 0)) / 12;
        bal -= Math.max(0, need);
      }
      if (bal < 0 && a >= retireAge) {
        if (depletedAge == null) depletedAge = a + (m + 1) / 12;
        bal = 0;
      }
    }
    points.push({ age: a + 1, balance: round0(bal) });
  }
  return { points, depleted_age: depletedAge == null ? null : Math.round(depletedAge * 10) / 10 };
}

/** The first age (from `age`) your savings reach `target` if you keep saving. */
export function ageReaching({
  age,
  start,
  monthlySavings,
  realRate,
  target,
  extra = 0,
}: {
  age: number;
  start: number;
  monthlySavings: number;
  realRate: number;
  target: number;
  extra?: number;
}): number | null {
  if (target <= 0) return age;
  const r = Math.pow(1 + realRate, 1 / 12) - 1;
  let bal = start;
  for (let m = 0; m <= (MAX_AGE - age) * 12; m++) {
    if (bal + extra >= target) return Math.round((age + m / 12) * 10) / 10;
    bal = bal * (1 + r) + monthlySavings;
  }
  return null;
}

/** The FI number: what the withdrawal rate needs to cover spending beyond other income. */
export function fiNumber({
  spending,
  otherIncome = 0,
  withdrawalPct,
}: {
  spending: number;
  otherIncome?: number;
  withdrawalPct: number;
}): number {
  return Math.max(0, (spending - otherIncome) / (withdrawalPct / 100));
}

/**
 * The whole picture for one set of inputs. `inputs` is a cleaned plan plus
 * `age`, `start` (invested today), `home_equity` and the resolved
 * `monthly_savings` and `annual_spending`.
 */
export function project(inputs: ProjectionInputs): RetirementProjection {
  const {
    age,
    start,
    retire_age: retireAge,
    end_age: endAge,
    return_pct: ret,
    inflation_pct: infl,
    withdrawal_pct: wr,
    annual_spending: spending,
    monthly_savings: monthlySavings,
    other_income: otherIncome,
    other_income_age: otherIncomeAge,
    home_equity: homeEquity = 0,
  } = inputs;
  const realRate = realReturn(ret, infl);
  // Social Security counts toward the FI number only once it starts; before
  // then the portfolio covers it all. Using it in the FI number is the
  // common shortcut, and the "lasts until" check below catches the gap.
  const target = fiNumber({ spending, otherIncome, withdrawalPct: wr });
  const fiAge = ageReaching({ age, start, monthlySavings, realRate, target, extra: homeEquity });
  const retireAt = Math.max(age, retireAge);
  const run = simulate({
    age,
    start,
    monthlySavings,
    retireAge: retireAt,
    endAge: Math.max(endAge, retireAt + 1),
    realRate,
    spending,
    otherIncome,
    otherIncomeAge,
    homeEquity,
  });
  const atRetirement = run.points.find((p) => p.age === retireAt)?.balance ?? start;

  // Savings needed each month to reach the FI number by your target age.
  const months = (retireAt - age) * 12;
  const r = Math.pow(1 + realRate, 1 / 12) - 1;
  // Home equity is added at retirement and stays level in today's dollars.
  const have = start * Math.pow(1 + r, months) + homeEquity;
  const growthOf1 = r === 0 ? months : (Math.pow(1 + r, months) - 1) / r;
  const needed = months === 0 ? null : Math.max(0, (target - have) / growthOf1);

  // How sensitive the answer is: two points of return either way.
  const fiAgeAt = (dr: number) =>
    ageReaching({ age, start, monthlySavings, realRate: realReturn(ret + dr, infl), target, extra: homeEquity });

  const year = (a: number | null) => (a == null ? null : Math.floor(inputs.birth_year_assumed + a));
  return {
    age,
    real_return_pct: Math.round(realRate * 1000) / 10,
    fi_number: round0(target),
    fi_age: fiAge,
    fi_year: year(fiAge),
    progress_pct: target > 0 ? Math.min(100, Math.round(((start + homeEquity) / target) * 1000) / 10) : 100,
    retire_age: retireAt,
    at_retirement: round0(atRetirement + (retireAt > age ? homeEquity : 0)),
    lasts: run.depleted_age == null,
    depleted_age: run.depleted_age,
    monthly_needed: needed == null ? null : round0(needed),
    range: { low_return: fiAgeAt(-2), high_return: fiAgeAt(2) },
    points: run.points.map((p) => ({ ...p, year: year(p.age) })),
  };
}

export class RetirementService implements IRetirementService {
  #retirementPlanStore: IRetirementPlanStore;
  #netWorthService: IReadonlyNetWorthService;
  #budgetService: IReadonlyBudgetService;

  constructor({
    retirementPlanStore,
    netWorthService,
    budgetService,
  }: {
    retirementPlanStore: IRetirementPlanStore;
    netWorthService: IReadonlyNetWorthService;
    budgetService: IReadonlyBudgetService;
  }) {
    this.#retirementPlanStore = retirementPlanStore;
    this.#netWorthService = netWorthService;
    this.#budgetService = budgetService;
  }

  getRetirementPlan(): RetirementPlan {
    const saved = this.#retirementPlanStore.getRetirementPlan();
    if (!saved) return { ...PLAN_DEFAULTS };
    try {
      return { ...PLAN_DEFAULTS, ...JSON.parse(saved) };
    } catch {
      return { ...PLAN_DEFAULTS };
    }
  }

  saveRetirementPlan(input: Record<string, unknown>): RetirementPlan {
    const plan = cleanPlan(input, this.getRetirementPlan());
    this.#retirementPlanStore.setRetirementPlan(JSON.stringify(plan));
    return plan;
  }

  // ---- What you have and what you save, from your accounts -------------------

  /** Average income, spending and leftover over the last 6 finished months with activity. */
  getSavingsHistory(month: string): SavingsHistory {
    const months: MonthSummary[] = [];
    const budget = this.#budgetService;
    for (let i = 1; i <= 6; i++) {
      const s = budget.getMonthSummary(shiftMonth(month, -i));
      if (s.income > 0 || s.spent > 0) months.push(s);
    }
    if (!months.length) return { months: 0, income: 0, spending: 0, savings: 0, savings_rate: null };
    const avg = (key: 'income' | 'spent') => months.reduce((t, s) => t + s[key], 0) / months.length;
    const income = avg('income'),
      spending = avg('spent');
    return {
      months: months.length,
      income: round2(income),
      spending: round2(spending),
      savings: round2(income - spending),
      savings_rate: income > 0 ? Math.round(((income - spending) / income) * 1000) / 10 : null,
    };
  }

  getRetirementActuals(today: string): RetirementActuals {
    const nw = this.#netWorthService.getCurrentNetWorth();
    const history = this.getSavingsHistory(today.slice(0, 7));
    // Keep three months of spending as an emergency fund; the rest could be invested.
    const spareCash = Math.max(0, nw.cash - history.spending * 3);
    return {
      investments: nw.investments,
      cash: nw.cash,
      spare_cash: round2(spareCash),
      home_equity: nw.home_equity,
      ...history,
    };
  }

  /**
   * The retirement view: your actual numbers, your saved plan (or `overrides`
   * to try numbers without saving), and the projection.
   */
  getRetirementSummary(today: string, overrides: Record<string, unknown> | null = null): RetirementSummary {
    const saved = this.getRetirementPlan();
    const plan = overrides ? cleanPlan(overrides, saved) : saved;
    const actuals = this.getRetirementActuals(today);
    const thisYear = Number(today.slice(0, 4));
    const birthYear = plan.birth_year ?? thisYear - 30;
    const age = Math.max(16, thisYear - birthYear);
    const start = Math.max(0, actuals.investments) + (plan.include_cash ? actuals.spare_cash : 0);
    const spending = plan.annual_spending ?? round0(actuals.spending * 12);
    const monthlySavings = plan.monthly_savings ?? Math.max(0, round0(actuals.savings));
    const homeEquity = plan.include_home ? Math.max(0, actuals.home_equity ?? 0) : 0;

    const projection = project({
      ...plan,
      age,
      start,
      annual_spending: spending,
      monthly_savings: monthlySavings,
      home_equity: homeEquity,
      birth_year_assumed: birthYear,
    });
    return {
      actuals,
      saved_plan: saved,
      plan,
      is_preview: Boolean(overrides),
      needs_birth_year: plan.birth_year == null,
      used: {
        start: round0(start),
        annual_spending: spending,
        monthly_savings: monthlySavings,
        home_equity: round0(homeEquity),
        spending_from: plan.annual_spending == null ? 'actual' : 'plan',
        savings_from: plan.monthly_savings == null ? 'actual' : 'plan',
      },
      projection,
    };
  }
}
