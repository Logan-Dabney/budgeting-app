// What the export report (../reports/export-report.ts) returns.

/** One CSV line: a transaction, or one part of a split transaction. */
export type ExportTransactionLine = {
  transaction_id: string;
  date: string;
  account_name: string;
  name: string;
  display_name: string | null;
  merchant_name: string | null;
  /** The line's amount: the part's for a split line. Positive = money out, as stored. */
  amount: number;
  /** The whole transaction's amount. */
  total_amount: number;
  category_name: string | null;
  fund_name: string | null;
  /** 1, 2, ... for the parts of a split transaction; null when it isn't split. */
  split_part: number | null;
  split_parts: number | null;
  split_note: string | null;
  /** Your tax tag (the part's own, else the transaction's); null = none set. */
  tax_tag: string | null;
  pending: number;
  hidden: number;
  note: string | null;
};

/** A table's row as it is stored, column names as SQLite has them. */
export type ExportRow = Record<string, unknown>;
