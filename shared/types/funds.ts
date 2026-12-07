// Sinking funds, as GET /api/funds sends them. Shared by the server and the web app. Types only, no values: import
// them with `import type`, so neither app needs this folder when it runs.

// A sinking fund or one of its groups, as GET /api/funds sends it (getFundPlan in
// server/src/domains/funds/fund-service.ts). A top-level fund also has its groups and
// the totals over itself and them.
export type Fund = {
  id: number;
  parent_id: number | null;
  name: string;
  emoji: string | null;
  target_amount: number | null;
  due_date: string | null;
  repeat_months: number;
  monthly_amount: number | null;
  starting_balance: number;
  next_due: string | null;
  past_due: boolean;
  months_left: number | null;
  balance: number;
  contributed: number;
  spent: number;
  spent_this_month: number;
  transactions: number;
  need: number;
  funded: boolean;
  short: number;
  monthly: number;
  contributed_this_month: number;
  still_this_month: number;
  groups?: Fund[];
  total?: {
    balance: number;
    target: number;
    monthly: number;
    still_this_month: number;
    spent_this_month: number;
    next_due: string | null;
  };
};

// GET /api/funds: the top-level funds (groups inside them) and the totals.
export type FundPlan = {
  month: string;
  funds: Fund[];
  totals: {
    balance: number;
    monthly: number;
    still_this_month: number;
    spent_this_month: number;
  };
};
