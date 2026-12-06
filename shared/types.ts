// Types shared by the server and the web app: the shapes the API sends and
// receives. Types only, no values: import them with `import type` so they are
// erased at run time and neither app needs this folder when it runs.

// expense counts as spending, income as income, and transfer (between your own
// accounts, card payments) is left out of both. Matches CATEGORY_KINDS in
// server/src/config/constants.ts and the CHECK on categories.kind.
export type CategoryKind = 'expense' | 'income' | 'transfer';

// A row of GET /api/categories.
export interface Category {
  id: number;
  name: string;
  kind: CategoryKind;
  monthly_budget: number;
  sort_order: number;
}

// A sinking fund or one of its groups, as GET /api/funds sends it (fundPlan in
// server/src/domains/funds/funds.ts). A top-level fund also has its groups and
// the totals over itself and them.
export interface Fund {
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
}

// GET /api/funds: the top-level funds (groups inside them) and the totals.
export interface FundPlan {
  month: string;
  funds: Fund[];
  totals: {
    balance: number;
    monthly: number;
    still_this_month: number;
    spent_this_month: number;
  };
}

// GET /api/health (no sign-in needed).
export interface Health {
  ok: boolean;
  demo: boolean;
  // Only in demo mode with the built-in passcode, for the lock screen.
  demoPasscode?: string;
}

// GET /api/info (signed in).
export interface ServerInfo {
  version: string;
  plaidEnv: string;
  demo: boolean;
  timezone: string;
  today: string;
}
