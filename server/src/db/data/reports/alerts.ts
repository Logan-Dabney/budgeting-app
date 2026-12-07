// Alerts and the weekly digest (domains/alerts/alerts.ts): the transaction scans behind
// budget, large-charge and digest alerts. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { TransactionRow, TransactionLineRow } from '../../types/transaction.ts';
import { rows } from '../../rows.ts';

export interface AlertsReads {
  /** Every transaction line between two days (inclusive), with its category. */
  lineCategories(from: string, to: string): { transaction_id: string; category_id: number | null }[];
  /** Whole transactions of at least that amount from that day on, except transfers. */
  largeCharges(minAmount: number, since: string): (TransactionRow & { category: string | null })[];
  /** Spending lines between two days (inclusive), with their category's name. */
  expenseLines(from: string, to: string): (TransactionLineRow & { category: string })[];
}

export function alertsReads(db: DatabaseSync) {
  const lineCategories = db.prepare(
    'SELECT transaction_id, category_id FROM transaction_lines WHERE date BETWEEN ? AND ?',
  );
  const largeCharges = db.prepare(
    `
    SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.amount >= ? AND t.date >= ? AND COALESCE(c.kind, 'expense') != 'transfer'`,
  );
  const expenseLines = db.prepare(
    `
    SELECT t.*, c.name AS category FROM transaction_lines t JOIN categories c ON c.id = t.category_id
    WHERE c.kind = 'expense' AND t.date BETWEEN ? AND ?`,
  );

  return {
    lineCategories: (from, to) =>
      rows<{ transaction_id: string; category_id: number | null }>(lineCategories.all(from, to)),
    largeCharges: (minAmount, since) =>
      rows<TransactionRow & { category: string | null }>(largeCharges.all(minAmount, since)),
    expenseLines: (from, to) => rows<TransactionLineRow & { category: string }>(expenseLines.all(from, to)),
  } satisfies AlertsReads;
}
