// The transaction_splits table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { ITransactionSplitStore } from '../interfaces/transaction-split-store.ts';
import type { NewTransactionSplit, TransactionSplitAmount } from '../types/transaction-split.ts';
import { Statement } from '../statement.ts';

export class TransactionSplitStore implements ITransactionSplitStore {
  #amounts: Statement<[transactionId: string], TransactionSplitAmount>;
  #insert: Statement<NewTransactionSplit>;
  #deleteOf: Statement<[transactionId: string]>;
  #setAmount: Statement<{ splitId: number; amount: number }>;
  #setTaxTag: Statement<{ transactionId: string; splitId: number; tag: string | null }>;
  #moveToPosted: Statement<{ pendingId: string; postedId: string }>;
  #toUncategorized: Statement;

  constructor(db: DatabaseSync) {
    this.#amounts = new Statement(
      db,
      'SELECT id, amount FROM transaction_splits WHERE transaction_id = ? ORDER BY sort_order, id',
    );
    this.#insert = new Statement(
      db,
      `
      INSERT INTO transaction_splits (transaction_id, category_id, amount, note, tax_tag, fund_id, sort_order)
      VALUES (:transaction_id, :category_id, :amount, :note, :tax_tag, :fund_id, :sort_order)`,
    );
    this.#deleteOf = new Statement(db, 'DELETE FROM transaction_splits WHERE transaction_id = ?');
    this.#setAmount = new Statement(db, 'UPDATE transaction_splits SET amount = :amount WHERE id = :splitId');
    this.#setTaxTag = new Statement(
      db,
      'UPDATE transaction_splits SET tax_tag = :tag WHERE id = :splitId AND transaction_id = :transactionId',
    );
    this.#moveToPosted = new Statement(
      db,
      `
      UPDATE transaction_splits SET transaction_id = :postedId
      WHERE transaction_id = :pendingId AND NOT EXISTS (SELECT 1 FROM transaction_splits WHERE transaction_id = :postedId)`,
    );
    // Writes this table, so it lives here although it reads categories.
    this.#toUncategorized = new Statement(
      db,
      `
      UPDATE transaction_splits SET category_id = (SELECT id FROM categories WHERE name = 'Uncategorized')
      WHERE category_id IS NULL`,
    );
  }

  getSplitAmountsInOrder(transactionId: string): TransactionSplitAmount[] {
    return this.#amounts.all(transactionId);
  }

  insertSplit(split: NewTransactionSplit): void {
    this.#insert.run({
      transaction_id: split.transaction_id,
      category_id: split.category_id,
      amount: split.amount,
      note: split.note,
      tax_tag: split.tax_tag,
      fund_id: split.fund_id,
      sort_order: split.sort_order,
    });
  }

  deleteSplitsOfTransaction(transactionId: string): void {
    this.#deleteOf.run(transactionId);
  }

  setSplitAmount(splitId: number, amount: number): void {
    this.#setAmount.run({ splitId, amount });
  }

  setSplitTaxTag(transactionId: string, splitId: number, tag: string | null): number {
    return Number(this.#setTaxTag.run({ transactionId, splitId, tag }).changes);
  }

  moveSplitsToPosted(pendingId: string, postedId: string): void {
    this.#moveToPosted.run({ pendingId, postedId });
  }

  moveSplitsWithoutCategoryToUncategorized(): void {
    this.#toUncategorized.run();
  }
}
