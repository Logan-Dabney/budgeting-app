// What the funds report returns (db/reports/fund-report.ts).

/** What one fund has paid for. */
export type FundSpentRow = {
  fund_id: number;
  total: number;
  /** How many lines. */
  n: number;
  /** The part on or after the day given. */
  this_month: number;
};

/** A spending line paid from a fund. */
export type FundSpendingRow = {
  transaction_id: string;
  /** null unless it's a part of a split transaction. */
  split_id: number | null;
  fund_id: number;
  date: string;
  amount: number;
  split_note: string | null;
  /** The merchant, else the description. */
  name: string;
  pending: number;
  category: string | null;
};

/** Fund spending in one category. */
export type FundCategorySpending = { category_id: number | null; amount: number };
