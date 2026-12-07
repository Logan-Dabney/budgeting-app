// The retirement projection: your saved plan, your actual numbers and when you could stop
// working. RetirementService (../retirement-service.ts) fills these.

/** The retirement plan; null fields mean "use what you actually do now". */
export type RetirementPlan = {
  birth_year: number | null;
  retire_age: number;
  end_age: number;
  return_pct: number;
  inflation_pct: number;
  withdrawal_pct: number;
  annual_spending: number | null;
  monthly_savings: number | null;
  other_income: number;
  other_income_age: number;
  include_home: boolean;
  include_cash: boolean;
};

/** Average income, spending and leftover over the last 6 finished months with activity. */
export type SavingsHistory = {
  months: number;
  income: number;
  spending: number;
  savings: number;
  savings_rate: number | null;
};

/** What you have invested and in cash today, and what you save. */
export type RetirementActuals = SavingsHistory & {
  investments: number;
  cash: number;
  spare_cash: number;
  home_equity: number | null;
};

/** The projection for one set of inputs (project in ../retirement-service.ts). */
export type RetirementProjection = {
  age: number;
  real_return_pct: number;
  fi_number: number;
  fi_age: number | null;
  fi_year: number | null;
  progress_pct: number;
  retire_age: number;
  at_retirement: number;
  lasts: boolean;
  depleted_age: number | null;
  monthly_needed: number | null;
  range: { low_return: number | null; high_return: number | null };
  points: { age: number; balance: number; year: number | null }[];
};

/** The retirement view: your numbers, the plan used and the projection. */
export type RetirementSummary = {
  actuals: RetirementActuals;
  saved_plan: RetirementPlan;
  plan: RetirementPlan;
  is_preview: boolean;
  needs_birth_year: boolean;
  used: {
    start: number;
    annual_spending: number;
    monthly_savings: number;
    home_equity: number;
    spending_from: 'actual' | 'plan';
    savings_from: 'actual' | 'plan';
  };
  projection: RetirementProjection;
};

export interface IReadonlyRetirementService {
  /** The saved plan, with the defaults for anything not saved. */
  getRetirementPlan(): RetirementPlan;
  /** Over the 6 months before `month` ('YYYY-MM'). */
  getSavingsHistory(month: string): SavingsHistory;
  getRetirementActuals(today: string): RetirementActuals;
  /** Pass plan fields in `overrides` to try other numbers without saving them. */
  getRetirementSummary(today: string, overrides?: Record<string, unknown> | null): RetirementSummary;
}

export interface IRetirementService extends IReadonlyRetirementService {
  /** Checks and saves the plan; anything left out keeps its saved value. 400 for a bad value. */
  saveRetirementPlan(input: Record<string, unknown>): RetirementPlan;
}
