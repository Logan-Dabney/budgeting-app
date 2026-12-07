// What the Ask report takes and returns (db/reports/ask-report.ts).

/** Search filters; null leaves one out. Values are already checked by the caller. */
export type AskSearchFilter = {
  from: string | null;
  to: string | null;
  /** Words in the description or merchant (trimmed). */
  text: string | null;
  /** A category name, any case (trimmed). */
  category: string | null;
  minAmount: number | null;
  maxAmount: number | null;
};

export type AskSearchRow = {
  date: string;
  merchant: string;
  description: string;
  amount: number;
  category: string | null;
  account: string;
  pending: number;
  /** The whole transaction's amount when this is a part of a split one. */
  part_of_split_totaling: number | null;
};

/** How many lines matched, their sum, and the newest of them. */
export type AskSearchResult = { n: number; total: number; rows: AskSearchRow[] };

export type AskBreakdownRow = {
  name: string;
  spent: number;
  transactions: number;
};

/** An account as Ask describes it. */
export type AskAccount = {
  name: string;
  type: string | null;
  subtype: string | null;
  balance: number | null;
  interest_rate: number | null;
  institution: string | null;
  entered_by_hand: number;
};
