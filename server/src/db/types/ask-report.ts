// What the Ask report takes and returns (db/reports/ask-report.ts).

/** Search filters; null leaves one out. Values are already checked by the caller. */
export type AskSearchFilter = {
  from: string | null;
  to: string | null;
  /** Words in the description, merchant, your name for it or your note (trimmed). */
  text: string | null;
  /** A category name, any case (trimmed). */
  category: string | null;
  minAmount: number | null;
  maxAmount: number | null;
};

export type AskSearchRow = {
  date: string;
  /** Your name for it when you set one, else the merchant or the bank's description. */
  merchant: string;
  description: string;
  /** Your note, null when none. */
  note: string | null;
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
