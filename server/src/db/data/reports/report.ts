// The monthly report (domains/insights/report.ts): the month's spending lines.
// Read-only. Net worth at the month's start and end comes from the
// net_worth_snapshots store, and money in and out of investment accounts from
// the investment activity store.
import type { DatabaseSync } from 'node:sqlite';
import { rows } from '../../rows.ts';

/** A spending line (a transaction, or one part of a split one) in an expense category. */
export interface ReportExpenseLine {
  transaction_id: string;
  /** null unless it's a part of a split transaction. */
  split_id: number | null;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  category: string;
}

export interface MonthlyReportReads {
  /** Spending lines between two days (inclusive), with their category's name. */
  expenseLines(from: string, to: string): ReportExpenseLine[];
}

export function monthlyReportReads(db: DatabaseSync) {
  const expenseLines = db.prepare(
    `
    SELECT t.transaction_id, t.split_id, t.date, t.name, t.merchant_name, t.amount, c.name AS category
    FROM transaction_lines t JOIN categories c ON c.id = t.category_id
    WHERE c.kind = 'expense' AND t.date BETWEEN ? AND ?`,
  );

  return {
    expenseLines: (from, to) => rows<ReportExpenseLine>(expenseLines.all(from, to)),
  } satisfies MonthlyReportReads;
}
