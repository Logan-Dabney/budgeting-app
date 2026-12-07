// The mortgage payoff planner: your saved extra payments and what they do to the payoff date
// and the interest. MortgagePayoffService (../mortgage-payoff-service.ts) fills these.

/** Extra payments you plan to make on a mortgage. */
export type MortgagePlan = {
  extra_monthly: number;
  extra_annual: number;
  annual_month: number;
  one_time: { month: string; amount: number }[];
};

/** Plan fields as the app sends them; numbers may arrive as strings, one_time as JSON text. */
export type PlanInput = {
  extra_monthly?: number | string | null;
  extra_annual?: number | string | null;
  annual_month?: number | string;
  one_time?: unknown;
};

/** A loan paid down month by month (amortize in ../mortgage-payoff-service.ts). */
export type Amortized = {
  months: number | null;
  payoff_month: string | null;
  never: boolean;
  total_interest: number | null;
  total_extra: number | null;
  schedule: { month: string; balance: number }[];
  years: { year: string; principal: number; interest: number; balance: number }[];
};

/** How much sooner, and how much less interest, one schedule is than another. */
export type Savings = { months_sooner: number; interest_saved: number } | null;

/** One mortgage's plan; the projections are left out while the rate or the payment is missing. */
export type PayoffPlan = {
  account_id: string;
  name: string;
  source: string;
  balance: number;
  interest_rate: number | null;
  monthly_payment: number | null;
  escrow_monthly: number | null;
  principal_and_interest: number | null;
  payment_from: string | null;
  saved_plan: MortgagePlan;
  plan: MortgagePlan;
  is_preview: boolean;
  missing: string[];
  baseline?: Amortized;
  with_plan?: Amortized;
  savings?: Savings;
  has_extra?: boolean;
  leftover_idea?: Savings & {
    typical_leftover: number;
    share_percent: number;
    amount: number;
    payoff_month: Amortized['payoff_month'];
  };
};

/** Every mortgage with a balance, planned from this month. */
export type MortgagePayoff = { start_month: string; mortgages: PayoffPlan[] };

export interface IReadonlyMortgagePayoffService {
  /** The saved plan, or an empty one. */
  getMortgagePlan(accountId: string): MortgagePlan;
  /**
   * Pass `accountId` with `overrides` to try other numbers for that mortgage without saving
   * them.
   */
  getMortgagePayoff(today: string, options?: { accountId?: string; overrides?: PlanInput | null }): MortgagePayoff;
}

export interface IMortgagePayoffService extends IReadonlyMortgagePayoffService {
  /** Null when there is no such mortgage; 400 for a plan that doesn't check out. */
  saveMortgagePlan(accountId: string, input: PlanInput): MortgagePlan | null;
}
