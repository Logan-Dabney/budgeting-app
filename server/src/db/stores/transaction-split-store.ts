// The transaction_splits table. Statements run inside whatever transaction the caller has open.
import type { ITransactionSplitStore } from '../interfaces/transaction-split-store.ts';
import type { NewTransactionSplit, TransactionSplitEdit, TransactionSplitRow } from '../types/transaction-split.ts';
import { BaseStore } from './base-store.ts';

export class TransactionSplitStore extends BaseStore implements ITransactionSplitStore {
  #inOrder = this.db.prepare<[transactionId: string], TransactionSplitRow>(
    'SELECT * FROM transaction_splits WHERE transaction_id = ? ORDER BY sort_order, id',
  );
  #byId = this.db.prepare<[splitId: number], TransactionSplitRow>('SELECT * FROM transaction_splits WHERE id = ?');
  #owedInCategory = this.db.prepare<[categoryId: number]>(`
      SELECT 1 FROM transaction_splits s JOIN shared_transactions t USING (transaction_id)
      WHERE s.category_id = ? AND s.owed_by IS NOT NULL LIMIT 1`);
  #insert = this.db.prepare<NewTransactionSplit>(`
      INSERT INTO transaction_splits (transaction_id, category_id, amount, note, tax_tag, fund_id, sort_order, owed_by)
      VALUES (:transaction_id, :category_id, :amount, :note, :tax_tag, :fund_id, :sort_order, :owed_by)`);
  // A part that is yours again has nothing to stop expecting.
  #update = this.db.prepare<TransactionSplitEdit>(`
      UPDATE transaction_splits SET category_id = :category_id, amount = :amount, note = :note, tax_tag = :tax_tag,
        fund_id = :fund_id, sort_order = :sort_order, owed_by = :owed_by,
        owed_closed_on = CASE WHEN :owed_by IS NULL THEN NULL ELSE owed_closed_on END
      WHERE id = :id`);
  #delete = this.db.prepare<[splitId: number]>('DELETE FROM transaction_splits WHERE id = ?');
  #deleteOf = this.db.prepare<[transactionId: string]>('DELETE FROM transaction_splits WHERE transaction_id = ?');
  #setAmount = this.db.prepare<{ splitId: number; amount: number }>(
    'UPDATE transaction_splits SET amount = :amount WHERE id = :splitId',
  );
  #setCategory = this.db.prepare<{ transactionId: string; categoryId: number }>(
    'UPDATE transaction_splits SET category_id = :categoryId WHERE transaction_id = :transactionId',
  );
  #setClosedOn = this.db.prepare<{ splitId: number; day: string | null }>(
    'UPDATE transaction_splits SET owed_closed_on = :day WHERE id = :splitId',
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

  getSplitsInOrder(transactionId: string): TransactionSplitRow[] {
    return this.#inOrder.all(transactionId);
  }

  getSplitById(splitId: number): TransactionSplitRow | undefined {
    return this.#byId.get(splitId);
  }

  hasOwedSplitInCategory(categoryId: number): boolean {
    return Boolean(this.#owedInCategory.get(categoryId));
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
      owed_by: split.owed_by,
    });
  }

  updateSplit(split: TransactionSplitEdit): void {
    this.#update.run({
      id: split.id,
      category_id: split.category_id,
      amount: split.amount,
      note: split.note,
      tax_tag: split.tax_tag,
      fund_id: split.fund_id,
      sort_order: split.sort_order,
      owed_by: split.owed_by,
    });
  }

  deleteSplit(splitId: number): void {
    this.#delete.run(splitId);
  }

  deleteSplitsOfTransaction(transactionId: string): void {
    this.#deleteOf.run(transactionId);
  }

  setSplitAmount(splitId: number, amount: number): void {
    this.#setAmount.run({ splitId, amount });
  }

  setCategoryOfSplits(transactionId: string, categoryId: number): void {
    this.#setCategory.run({ transactionId, categoryId });
  }

  setSplitOwedClosedOn(splitId: number, day: string | null): void {
    this.#setClosedOn.run({ splitId, day });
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
