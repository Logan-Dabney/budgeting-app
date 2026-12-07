// The transactions report. Read-only: a transaction with its category, and
// split parts with their category names.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IReadonlyTransactionReport } from '../interfaces/transaction-report.ts';
import type { TransactionWithCategory, SplitPart, UnbalancedSplit } from '../types/transaction-report.ts';
import { row, rows } from '../rows.ts';

export class TransactionReport implements IReadonlyTransactionReport {
  #withCategory: StatementSync;
  #splitParts: StatementSync;
  #splitPartsOfMany: StatementSync;
  #unbalanced: StatementSync;

  constructor(db: DatabaseSync) {
    this.#withCategory = db.prepare(`
      SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE transaction_id = ?`);
    this.#splitParts = db.prepare(`
      SELECT s.id, s.category_id, c.name AS category, c.kind AS category_kind, s.amount, s.note, s.tax_tag, s.fund_id
      FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
      WHERE s.transaction_id = ? ORDER BY s.sort_order, s.id`);
    this.#splitPartsOfMany = db.prepare(`
      SELECT s.transaction_id, s.id, s.category_id, c.name AS category, c.kind AS category_kind, s.amount, s.note, s.tax_tag, s.fund_id
      FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
      WHERE s.transaction_id IN (SELECT value FROM json_each(?)) ORDER BY s.sort_order, s.id`);
    this.#unbalanced = db.prepare(`
      SELECT t.transaction_id, t.amount FROM transactions t JOIN transaction_splits s USING (transaction_id)
      GROUP BY t.transaction_id HAVING ROUND(SUM(s.amount) * 100) != ROUND(t.amount * 100)`);
  }

  getTransactionWithCategory(transactionId: string): TransactionWithCategory | undefined {
    return row<TransactionWithCategory>(this.#withCategory.get(transactionId));
  }

  getSplitPartsInOrder(transactionId: string): SplitPart[] {
    return rows<SplitPart>(this.#splitParts.all(transactionId));
  }

  getSplitPartsOfTransactionsInOrder(transactionIds: string[]): (SplitPart & { transaction_id: string })[] {
    return rows<SplitPart & { transaction_id: string }>(this.#splitPartsOfMany.all(JSON.stringify(transactionIds)));
  }

  getUnbalancedSplitTransactions(): UnbalancedSplit[] {
    return rows<UnbalancedSplit>(this.#unbalanced.all());
  }
}
