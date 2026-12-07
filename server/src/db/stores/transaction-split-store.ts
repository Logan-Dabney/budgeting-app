// The transaction_splits table. Statements run inside whatever transaction the caller has open.
import type { ITransactionSplitStore } from '../interfaces/transaction-split-store.ts';
import type { NewTransactionSplit, TransactionSplitAmount } from '../types/transaction-split.ts';
import { UsesDatabase } from '../database.ts';

export class TransactionSplitStore extends UsesDatabase implements ITransactionSplitStore {
  #amounts = this.db.prepare<[transactionId: string], TransactionSplitAmount>(
    'SELECT id, amount FROM transaction_splits WHERE transaction_id = ? ORDER BY sort_order, id',
  );
  #insert = this.db.prepare<NewTransactionSplit>(`
      INSERT INTO transaction_splits (transaction_id, category_id, amount, note, tax_tag, fund_id, sort_order)
      VALUES (:transaction_id, :category_id, :amount, :note, :tax_tag, :fund_id, :sort_order)`);
  #deleteOf = this.db.prepare<[transactionId: string]>('DELETE FROM transaction_splits WHERE transaction_id = ?');
  #setAmount = this.db.prepare<{ splitId: number; amount: number }>(
    'UPDATE transaction_splits SET amount = :amount WHERE id = :splitId',
  );
  #setTaxTag = this.db.prepare<{ transactionId: string; splitId: number; tag: string | null }>(
    'UPDATE transaction_splits SET tax_tag = :tag WHERE id = :splitId AND transaction_id = :transactionId',
  );
  #moveToPosted = this.db.prepare<{ pendingId: string; postedId: string }>(`
      UPDATE transaction_splits SET transaction_id = :postedId
      WHERE transaction_id = :pendingId AND NOT EXISTS (SELECT 1 FROM transaction_splits WHERE transaction_id = :postedId)`);
  // Writes this table, so it lives here although it reads categories.
  #toUncategorized = this.db.prepare(`
      UPDATE transaction_splits SET category_id = (SELECT id FROM categories WHERE name = 'Uncategorized')
      WHERE category_id IS NULL`);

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
