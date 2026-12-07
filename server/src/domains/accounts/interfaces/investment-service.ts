// The investment view: holdings across brokerages, what they cost, how they're split up, and
// dividends and deposits over time. InvestmentService (../investment-service.ts) fills these.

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

export interface IReadonlyInvestmentService {
  getInvestmentSummary(today: string): InvestmentSummary;
  /** From `fromDate` ('YYYY-MM-DD') on. */
  getInvestmentHistory(fromDate: string): InvestmentHistory;
}
