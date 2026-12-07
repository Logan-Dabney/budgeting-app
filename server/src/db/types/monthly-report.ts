// What the monthly report returns (db/reports/monthly-report.ts).

/** A spending line (a transaction, or one part of a split one) in an expense category. */
export type ReportExpenseLine = {
  transaction_id: string;
  /** null unless it's a part of a split transaction. */
  split_id: number | null;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  category: string;
};
