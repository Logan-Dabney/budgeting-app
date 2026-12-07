// The transaction_splits table: the parts of split transactions
// (domains/transactions/split-service.ts). The parts with their category names join
// categories, so they are in the transactions report.
import type { NewTransactionSplit, TransactionSplitAmount } from '../types/transaction-split.ts';

export interface IReadonlyTransactionSplitStore {
  /** The parts' ids and amounts, in order. */
  getSplitAmountsInOrder(transactionId: string): TransactionSplitAmount[];
}

export interface ITransactionSplitStore extends IReadonlyTransactionSplitStore {
  insertSplit(split: NewTransactionSplit): void;
  /** Removes the transaction's split (all its parts). */
  deleteSplitsOfTransaction(transactionId: string): void;
  setSplitAmount(splitId: number, amount: number): void;
  /** Returns how many parts changed (0 if the part isn't on that transaction). */
  setSplitTaxTag(transactionId: string, splitId: number, tag: string | null): number;
  /** Moves a pending charge's split to its posted transaction, unless that one has its own. */
  moveSplitsToPosted(pendingId: string, postedId: string): void;
  /** Parts left without a category (it was deleted) go to Uncategorized. */
  moveSplitsWithoutCategoryToUncategorized(): void;
}
