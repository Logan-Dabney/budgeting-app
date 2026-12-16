// The shapes DebtService takes and returns (../interfaces/debt-service.ts).

/** A debt as the app shows it, with the minimum the planner uses. */
export type Debt = {
  account_id: string;
  name: string;
  type: string;
  subtype: string | null;
  institution: string | null;
  manual: boolean;
  balance: number;
  interest_rate: number | null;
  min_payment: number | null;
  next_payment_due: string | null;
  from_lender: boolean;
  min_payment_estimated: boolean;
  /** The monthly minimum the planner pays: the one entered, the principal and interest, or an estimate. */
  plan_minimum: number;
  excludes_escrow?: boolean;
};

/** One way of paying the debts off, month by month (simulate in ../debt-service.ts). */
export type PayoffSimulation = {
  strategy: string;
  monthly_payment: number;
  months: number | null;
  debt_free_month: string | null;
  never: boolean;
  total_interest: number;
  /** The debts in the order the strategy aims extra money at them; the first gets it now. */
  order: { account_id: string; name: string; paid_off_month: string | null; interest: number }[];
  schedule?: { month: string; balance: number }[];
};

/** The debt planner: your debts, the plans compared, and the debt to aim extra money at. */
export type DebtPlan = {
  debts: Debt[];
  total?: number;
  extra: number;
  strategy: string;
  focus?: (Debt & { rate: number }) | null;
  plans: { avalanche: PayoffSimulation; snowball: PayoffSimulation; minimum: PayoffSimulation } | null;
  compared_to_minimums?: { minimums_never_finish: true } | { months_sooner: number; interest_saved: number } | null;
  missing_rates: string[];
};
