// The shapes RetirementService takes and returns (../interfaces/retirement-service.ts).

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

/**
 * One run of the portfolio from `age` to `endAge` (simulate in ../retirement-service.ts): saving
 * until `retireAge`, then withdrawing what `spending` (yearly) needs beyond `otherIncome`.
 */
export type SimulationInput = {
  age: number;
  start: number;
  monthlySavings: number;
  retireAge: number;
  endAge: number;
  realRate: number;
  spending: number;
  otherIncome?: number;
  otherIncomeAge?: number;
  homeEquity?: number;
};

/** The balance at each birthday, and the age the money runs out (null if it lasts). */
export type Simulation = { points: { age: number; balance: number }[]; depleted_age: number | null };

/**
 * What project (../retirement-service.ts) works from: a cleaned plan with the spending and
 * savings worked out, plus your age, what is invested today and the home equity counted.
 */
export type ProjectionInputs = RetirementPlan & {
  age: number;
  start: number;
  annual_spending: number;
  monthly_savings: number;
  home_equity?: number;
  /** The birth year used: the plan's, or one assumed from age 30. */
  birth_year_assumed: number;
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
