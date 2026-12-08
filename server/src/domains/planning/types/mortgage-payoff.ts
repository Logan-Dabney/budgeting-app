// The shapes MortgagePayoffService takes and returns (../interfaces/mortgage-payoff-service.ts).
import type { MortgagePlanRow } from '../../../db/types/mortgage-plan.ts';

/** Extra payments you plan to make on a mortgage. */
export type MortgagePlan = Pick<MortgagePlanRow, 'extra_monthly' | 'extra_annual' | 'annual_month'> & {
  one_time: { month: string; amount: number }[];
};

/** Plan fields as the app sends them; numbers may arrive as strings, one_time as JSON text. */
export type PlanInput = {
  extra_monthly?: number | string | null;
  extra_annual?: number | string | null;
  annual_month?: number | string;
  one_time?: unknown;
};

/**
 * A loan to pay down from `startMonth` (amortize in ../mortgage-payoff-service.ts), with any
 * extra payments on top: every month, once a year in `annualMonth` (1-12), and one-time ones.
 */
export type LoanTerms = {
  balance: number;
  /** APR in percent; none counts as 0. */
  rate: number | null;
  payment: number;
  startMonth: string;
  extraMonthly?: number;
  extraAnnual?: number;
  annualMonth?: number;
  oneTime?: MortgagePlan['one_time'];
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
  baseline?: Amortized | null;
  with_plan?: Amortized | null;
  savings?: Savings;
  has_extra?: boolean;
  /** months_sooner and interest_saved are left out when either schedule never finishes. */
  leftover_idea?: Partial<NonNullable<Savings>> & {
    typical_leftover: number;
    share_percent: number;
    amount: number;
    payoff_month: Amortized['payoff_month'];
  };
};

/** Every mortgage with a balance, planned from this month. */
export type MortgagePayoff = { start_month: string; mortgages: PayoffPlan[] };
