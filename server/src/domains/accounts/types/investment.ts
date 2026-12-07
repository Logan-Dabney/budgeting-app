// The shapes InvestmentService takes and returns (../interfaces/investment-service.ts).

/** What you hold, what it cost, its asset classes, accounts and recent activity. */
export type InvestmentSummary = {
  total: number;
  cost_basis: number;
  gain: number;
  gain_pct: number | null;
  has_cost_basis: boolean;
  allocation: { id: string; label: string; value: number; pct: number }[];
  accounts: Record<string, unknown>[];
  holdings: Record<string, unknown>[];
  income: { dividends_ytd: number; dividends_12m: number; deposits_12m: number; withdrawals_12m: number };
  activity: unknown[];
};

/** The investments line from the daily net worth snapshots. */
export type InvestmentHistory = {
  points: { date: string; value: number }[];
  change: number;
  since: string | null;
};
