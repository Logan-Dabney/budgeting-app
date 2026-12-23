// The transaction_splits table: the parts of split transactions
// (domains/transactions/split-service.ts). The parts with their category names join
// categories, so they are in the transactions report.
import type { NewTransactionSplit, TransactionSplitEdit, TransactionSplitRow } from '../types/transaction-split.ts';

export interface IReadonlyTransactionSplitStore {
  getSplitsInOrder(transactionId: string): TransactionSplitRow[];
  getSplitById(splitId: number): TransactionSplitRow | undefined;
  /** Whether a part someone owes you, still open or not, is in the category. */
  hasOwedSplitInCategory(categoryId: number): boolean;
}

export interface ITransactionSplitStore extends IReadonlyTransactionSplitStore {
  insertSplit(split: NewTransactionSplit): void;
  /** Saves everything an edit can change; the part keeps its id, so what paid it back stays with it. */
  updateSplit(split: TransactionSplitEdit): void;
  deleteSplit(splitId: number): void;
  /** Removes the transaction's split (all its parts). */
  deleteSplitsOfTransaction(transactionId: string): void;
  setSplitAmount(splitId: number, amount: number): void;
  /** Puts every part of the transaction in one category. */
  setCategoryOfSplits(transactionId: string, categoryId: number): void;
  /** The day you stopped expecting an owed part; null expects it again. */
  setSplitOwedClosedOn(splitId: number, day: string | null): void;
  /** Returns how many parts changed (0 if the part isn't on that transaction). */
  setSplitTaxTag(transactionId: string, splitId: number, tag: string | null): number;
  /** Moves a pending charge's split to its posted transaction, unless that one has its own. */
  moveSplitsToPosted(pendingId: string, postedId: string): void;
  /** Parts left without a category (it was deleted) go to Uncategorized. */
  moveSplitsWithoutCategoryToUncategorized(): void;
}
