// The transaction_splits table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { ITransactionSplitStore } from '../interfaces/transaction-split-store.ts';
import type { NewTransactionSplit, TransactionSplitAmount } from '../types/transaction-split.ts';
import { rows } from '../rows.ts';

export class TransactionSplitStore implements ITransactionSplitStore {
  #amounts: StatementSync;
  #insert: StatementSync;
  #deleteOf: StatementSync;
  #setAmount: StatementSync;
  #setTaxTag: StatementSync;
  #moveToPosted: StatementSync;
  #toUncategorized: StatementSync;

  constructor(db: DatabaseSync) {
    this.#amounts = db.prepare(
      'SELECT id, amount FROM transaction_splits WHERE transaction_id = ? ORDER BY sort_order, id',
    );
    this.#insert = db.prepare(`
      INSERT INTO transaction_splits (transaction_id, category_id, amount, note, tax_tag, fund_id, sort_order)
      VALUES (:transaction_id, :category_id, :amount, :note, :tax_tag, :fund_id, :sort_order)`);
    this.#deleteOf = db.prepare('DELETE FROM transaction_splits WHERE transaction_id = ?');
    this.#setAmount = db.prepare('UPDATE transaction_splits SET amount = :amount WHERE id = :splitId');
    this.#setTaxTag = db.prepare(
      'UPDATE transaction_splits SET tax_tag = :tag WHERE id = :splitId AND transaction_id = :transactionId',
    );
    this.#moveToPosted = db.prepare(`
      UPDATE transaction_splits SET transaction_id = :postedId
      WHERE transaction_id = :pendingId AND NOT EXISTS (SELECT 1 FROM transaction_splits WHERE transaction_id = :postedId)`);
    // Writes this table, so it lives here although it reads categories.
    this.#toUncategorized = db.prepare(`
      UPDATE transaction_splits SET category_id = (SELECT id FROM categories WHERE name = 'Uncategorized')
      WHERE category_id IS NULL`);
  }

  getSplitAmountsInOrder(transactionId: string): TransactionSplitAmount[] {
    return rows<TransactionSplitAmount>(this.#amounts.all(transactionId));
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
