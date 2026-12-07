// The transactions report. Read-only: a transaction with its category, split parts with
// their category names, and spending lines with theirs.
import type { DatabaseSync } from 'node:sqlite';
import type { IReadonlyTransactionReport } from '../interfaces/transaction-report.ts';
import type {
  TransactionWithCategory,
  SplitPart,
  UnbalancedSplit,
  ExpenseLineWithCategory,
} from '../types/transaction-report.ts';
import { Statement } from '../statement.ts';

export class TransactionReport implements IReadonlyTransactionReport {
  #withCategory: Statement<[transactionId: string], TransactionWithCategory>;
  #splitParts: Statement<[transactionId: string], SplitPart>;
  #splitPartsOfMany: Statement<[transactionIds: string], SplitPart & { transaction_id: string }>;
  #unbalanced: Statement<[], UnbalancedSplit>;
  #expenseLines: Statement<{ from: string; to: string }, ExpenseLineWithCategory>;

  constructor(db: DatabaseSync) {
    this.#withCategory = new Statement(
      db,
      `
      SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE transaction_id = ?`,
    );
    this.#splitParts = new Statement(
      db,
      `
      SELECT s.id, s.category_id, c.name AS category, c.kind AS category_kind, s.amount, s.note, s.tax_tag, s.fund_id
      FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
      WHERE s.transaction_id = ? ORDER BY s.sort_order, s.id`,
    );
    this.#splitPartsOfMany = new Statement(
      db,
      `
      SELECT s.transaction_id, s.id, s.category_id, c.name AS category, c.kind AS category_kind, s.amount, s.note, s.tax_tag, s.fund_id
      FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
      WHERE s.transaction_id IN (SELECT value FROM json_each(?)) ORDER BY s.sort_order, s.id`,
    );
    this.#unbalanced = new Statement(
      db,
      `
      SELECT t.transaction_id, t.amount FROM transactions t JOIN transaction_splits s USING (transaction_id)
      GROUP BY t.transaction_id HAVING ROUND(SUM(s.amount) * 100) != ROUND(t.amount * 100)`,
    );
    this.#expenseLines = new Statement(
      db,
      `
      SELECT t.*, c.name AS category FROM transaction_lines t JOIN categories c ON c.id = t.category_id
      WHERE c.kind = 'expense' AND t.date BETWEEN :from AND :to`,
    );
  }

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
}
