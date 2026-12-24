// The transactions report. Read-only: a transaction with its category, split parts with
// their category names, and spending lines with theirs.
import type { IReadonlyTransactionReport } from '../interfaces/transaction-report.ts';
import type {
  TransactionWithCategory,
  SplitPart,
  UnbalancedSplit,
  ExpenseLineWithCategory,
  PendingCharge,
  MovedTransaction,
} from '../types/transaction-report.ts';
import { COUNTED_PART, PAID_BACK } from '../owed-sql.ts';
import { BaseReport } from './base-report.ts';

const SPLIT_PART = `s.id, s.category_id, c.name AS category, c.kind AS category_kind, s.amount, s.note, s.tax_tag, s.fund_id,
        s.owed_by, s.owed_closed_on, ROUND(${PAID_BACK}, 2) AS paid_back, ${COUNTED_PART} AS counted`;

export class TransactionReport extends BaseReport implements IReadonlyTransactionReport {
  #withCategory = this.db.prepare<[transactionId: string], TransactionWithCategory>(`
      SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE transaction_id = ?`);
  #splitParts = this.db.prepare<[transactionId: string], SplitPart>(`
      SELECT ${SPLIT_PART}
      FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
      WHERE s.transaction_id = ? ORDER BY s.sort_order, s.id`);
  #splitPartsOfMany = this.db.prepare<[transactionIds: string], SplitPart & { transaction_id: string }>(`
      SELECT s.transaction_id, ${SPLIT_PART}
      FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
      WHERE s.transaction_id IN (SELECT value FROM json_each(?)) ORDER BY s.sort_order, s.id`);
  #unbalanced = this.db.prepare<[], UnbalancedSplit>(`
      SELECT t.transaction_id, t.amount FROM transactions t JOIN transaction_splits s USING (transaction_id)
      GROUP BY t.transaction_id HAVING ROUND(SUM(s.amount) * 100) != ROUND(t.amount * 100)`);
  #expenseLines = this.db.prepare<{ from: string; to: string }, ExpenseLineWithCategory>(`
      SELECT t.*, c.name AS category FROM transaction_lines t JOIN categories c ON c.id = t.category_id
      WHERE c.kind = 'expense' AND t.date BETWEEN :from AND :to`);
  #pendingCharges = this.db.prepare<[accountId: string], PendingCharge>(`
      SELECT t.transaction_id, t.date, t.authorized_date, t.amount, t.name, t.pending,
        (t.category_source IS 'user' OR t.fund_source IS 'user' OR t.hidden = 1
          OR EXISTS (SELECT 1 FROM transaction_notes n WHERE n.transaction_id = t.transaction_id)
          OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)
          OR EXISTS (SELECT 1 FROM shared_costs x WHERE x.transaction_id = t.transaction_id)
          OR EXISTS (SELECT 1 FROM receipts r WHERE r.transaction_id = t.transaction_id)
          OR EXISTS (SELECT 1 FROM tax_tags g WHERE g.transaction_id = t.transaction_id)) AS edited
      FROM transactions t
      WHERE t.account_id = ? AND t.pending = 1 AND t.import_source IS NULL`);
  #moved = this.db.prepare<[accountId: string], MovedTransaction>(`
      SELECT t.transaction_id, t.date, t.amount, t.name, m.new_id, m.by_day_only
      FROM simplefin_moved_transactions m JOIN transactions t USING (transaction_id) WHERE t.account_id = ?`);

  getTransactionWithCategory(transactionId: string): TransactionWithCategory | undefined {
    return this.#withCategory.get(transactionId);
  }

  getSplitPartsInOrder(transactionId: string): SplitPart[] {
    return this.#splitParts.all(transactionId);
  }

  getSplitPartsOfTransactionsInOrder(transactionIds: string[]): (SplitPart & { transaction_id: string })[] {
    return this.#splitPartsOfMany.all(JSON.stringify(transactionIds));
  }

  getUnbalancedSplitTransactions(): UnbalancedSplit[] {
    return this.#unbalanced.all();
  }

  getExpenseLinesBetween(from: string, to: string): ExpenseLineWithCategory[] {
    return this.#expenseLines.all({ from, to });
  }

  getMovedTransactions(accountId: string): MovedTransaction[] {
    return this.#moved.all(accountId);
  }

  getPendingCharges(accountId: string): PendingCharge[] {
    return this.#pendingCharges.all(accountId);
  }
}
