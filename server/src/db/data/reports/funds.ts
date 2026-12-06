// Sinking funds (domains/funds/funds.ts): what each fund has paid for, the spending behind
// a fund's activity list, and fund spending per category for the budget.
// Read-only.
import type { DatabaseSync } from 'node:sqlite';
import { rows } from '../../rows.ts';

/** What one fund has paid for. */
export interface FundSpentRow {
  fund_id: number;
  total: number;
  /** How many lines. */
  n: number;
  /** The part on or after the day given. */
  this_month: number;
}

/** A spending line paid from a fund. */
export interface FundSpendingRow {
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
}

export interface FundsReads {
  /** Every fund that has paid for something, with the part on or after monthStart. */
  spent(monthStart: string): FundSpentRow[];
  /** The newest `limit` lines paid from these funds. */
  spending(fundIds: number[], limit: number): FundSpendingRow[];
  /** Spending paid from funds between two days (inclusive), per category. */
  spendingByCategory(from: string, to: string): { category_id: number | null; amount: number }[];
}

export function fundsReads(db: DatabaseSync) {
  const spent = db.prepare(
    `SELECT fund_id, SUM(amount) AS total, COUNT(*) AS n,
      SUM(CASE WHEN date >= ? THEN amount ELSE 0 END) AS this_month
    FROM transaction_lines WHERE fund_id IS NOT NULL GROUP BY fund_id`,
  );
  const spending = db.prepare(
    `SELECT l.transaction_id, l.split_id, l.fund_id, l.date, l.amount, l.split_note,
      COALESCE(l.merchant_name, l.name) AS name, l.pending, c.name AS category
    FROM transaction_lines l LEFT JOIN categories c ON c.id = l.category_id
    WHERE l.fund_id IN (SELECT value FROM json_each(?)) ORDER BY l.date DESC LIMIT ?`,
  );
  const spendingByCategory = db.prepare(
    `SELECT category_id, SUM(amount) AS amount FROM transaction_lines
    WHERE fund_id IS NOT NULL AND date BETWEEN ? AND ? GROUP BY category_id`,
  );

  return {
    spent: (monthStart) => rows<FundSpentRow>(spent.all(monthStart)),
    spending: (fundIds, limit) => rows<FundSpendingRow>(spending.all(JSON.stringify(fundIds), limit)),
    spendingByCategory: (from, to) =>
      rows<{ category_id: number | null; amount: number }>(spendingByCategory.all(from, to)),
  } satisfies FundsReads;
}
