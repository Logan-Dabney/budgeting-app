// One transaction as the app shows it after an edit (Activity), and the parts
// of split transactions with their category names (domains/transactions/splits.ts).
// These join tables, so they live here and not in the stores. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { TransactionRow } from '../../types/transaction.ts';
import { row, rows } from '../../rows.ts';

/** One part of a split, with its category's name and kind. */
export type SplitPart = {
  id: number;
  category_id: number | null;
  category: string | null;
  category_kind: string | null;
  amount: number;
  note: string | null;
  tax_tag: string | null;
  fund_id: number | null;
};

export interface TransactionReads {
  /** The row with its category's name. */
  getTransactionWithCategory(transactionId: string): (TransactionRow & { category: string | null }) | undefined;
  /** The parts of one transaction, in order. */
  getSplitParts(transactionId: string): SplitPart[];
  /** The parts of many transactions, in order, each with its transaction_id. */
  getSplitPartsOfTransactions(transactionIds: string[]): (SplitPart & { transaction_id: string })[];
  /** Split transactions whose parts don't add up to their amount any more. */
  getUnbalancedSplitTransactions(): { transaction_id: string; amount: number }[];
}

export function transactionReads(db: DatabaseSync) {
  const withCategory = db.prepare(`
    SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE transaction_id = ?`);
  const splitParts = db.prepare(`
    SELECT s.id, s.category_id, c.name AS category, c.kind AS category_kind, s.amount, s.note, s.tax_tag, s.fund_id
    FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
    WHERE s.transaction_id = ? ORDER BY s.sort_order, s.id`);
  const splitPartsOfMany = db.prepare(`
    SELECT s.transaction_id, s.id, s.category_id, c.name AS category, c.kind AS category_kind, s.amount, s.note, s.tax_tag, s.fund_id
    FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
    WHERE s.transaction_id IN (SELECT value FROM json_each(?)) ORDER BY s.sort_order, s.id`);
  const unbalanced = db.prepare(`
    SELECT t.transaction_id, t.amount FROM transactions t JOIN transaction_splits s USING (transaction_id)
    GROUP BY t.transaction_id HAVING ROUND(SUM(s.amount) * 100) != ROUND(t.amount * 100)`);

  return {
    getTransactionWithCategory: (id) => row<TransactionRow & { category: string | null }>(withCategory.get(id)),
    getSplitParts: (id) => rows<SplitPart>(splitParts.all(id)),
    getSplitPartsOfTransactions: (ids) =>
      rows<SplitPart & { transaction_id: string }>(splitPartsOfMany.all(JSON.stringify(ids))),
    getUnbalancedSplitTransactions: () => rows<{ transaction_id: string; amount: number }>(unbalanced.all()),
  } satisfies TransactionReads;
}
