// The monthly report (domains/insights/report.ts): net worth at the month's start and end,
// money in and out of investment accounts, and the month's spending lines.
// Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { SnapshotRow } from '../history.ts';
import { row, rows } from '../../rows.ts';

const DIVIDENDS = "('dividend', 'qualified dividend', 'non-qualified dividend', 'interest')";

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
  /** The last snapshot before that day. */
  snapshotBefore(date: string): SnapshotRow | undefined;
  /** The first snapshot between two days (inclusive). */
  firstSnapshotBetween(from: string, to: string): SnapshotRow | undefined;
  /** The last snapshot on or before that day. */
  snapshotOnOrBefore(date: string): SnapshotRow | undefined;
  /** Dividends and interest into investment accounts between two days, positive; null when none. */
  dividends(from: string, to: string): number | null;
  /** Cash deposits and contributions into investment accounts, positive; null when none. */
  deposits(from: string, to: string): number | null;
  /** Cash withdrawals and distributions from investment accounts, positive; null when none. */
  withdrawals(from: string, to: string): number | null;
  hasInvestmentAccounts(): boolean;
  /** Spending lines between two days (inclusive), with their category's name. */
  expenseLines(from: string, to: string): ReportExpenseLine[];
}

export function monthlyReportReads(db: DatabaseSync) {
  const snapshotBefore = db.prepare('SELECT * FROM net_worth_snapshots WHERE date < ? ORDER BY date DESC LIMIT 1');
  const firstSnapshotBetween = db.prepare(
    'SELECT * FROM net_worth_snapshots WHERE date BETWEEN ? AND ? ORDER BY date LIMIT 1',
  );
  const snapshotOnOrBefore = db.prepare('SELECT * FROM net_worth_snapshots WHERE date <= ? ORDER BY date DESC LIMIT 1');
  // Plaid: money into the account is negative.
  const dividends = db.prepare(
    `SELECT -SUM(amount) AS n FROM investment_transactions WHERE subtype IN ${DIVIDENDS} AND date BETWEEN ? AND ?`,
  );
  const deposits = db.prepare(`SELECT -SUM(amount) AS n FROM investment_transactions
    WHERE type = 'cash' AND subtype IN ('deposit', 'contribution') AND date BETWEEN ? AND ?`);
  const withdrawals = db.prepare(`SELECT SUM(amount) AS n FROM investment_transactions
    WHERE type = 'cash' AND subtype IN ('withdrawal', 'distribution') AND date BETWEEN ? AND ?`);
  const hasInvestmentAccounts = db.prepare("SELECT 1 FROM accounts WHERE type IN ('investment', 'brokerage') LIMIT 1");
  const expenseLines = db.prepare(
    `
    SELECT t.transaction_id, t.split_id, t.date, t.name, t.merchant_name, t.amount, c.name AS category
    FROM transaction_lines t JOIN categories c ON c.id = t.category_id
    WHERE c.kind = 'expense' AND t.date BETWEEN ? AND ?`,
  );

  return {
    snapshotBefore: (date) => row<SnapshotRow>(snapshotBefore.get(date)),
    firstSnapshotBetween: (from, to) => row<SnapshotRow>(firstSnapshotBetween.get(from, to)),
    snapshotOnOrBefore: (date) => row<SnapshotRow>(snapshotOnOrBefore.get(date)),
    dividends: (from, to) => dividends.get(from, to).n as number | null,
    deposits: (from, to) => deposits.get(from, to).n as number | null,
    withdrawals: (from, to) => withdrawals.get(from, to).n as number | null,
    hasInvestmentAccounts: () => Boolean(hasInvestmentAccounts.get()),
    expenseLines: (from, to) => rows<ReportExpenseLine>(expenseLines.all(from, to)),
  } satisfies MonthlyReportReads;
}
