// One transaction as the app shows it after an edit (Activity), and the parts
// of split transactions with their category names (domains/transactions/split-service.ts),
// and spending lines with their category (the weekly digest and the monthly report).
import type {
  TransactionWithCategory,
  SplitPart,
  UnbalancedSplit,
  ExpenseLineWithCategory,
  PendingCharge,
  MovedTransaction,
} from '../types/transaction-report.ts';

export interface IReadonlyTransactionReport {
  /** The row with its category's name. */
  getTransactionWithCategory(transactionId: string): TransactionWithCategory | undefined;
  /** The parts of one transaction, in order. */
  getSplitPartsInOrder(transactionId: string): SplitPart[];
  /** The parts of many transactions, in order, each with its transaction_id. */
  getSplitPartsOfTransactionsInOrder(transactionIds: string[]): (SplitPart & { transaction_id: string })[];
  /** Split transactions whose parts don't add up to their amount any more. */
  getUnbalancedSplitTransactions(): UnbalancedSplit[];
  /** Spending lines between two days (inclusive), with their category's name. */
  getExpenseLinesBetween(from: string, to: string): ExpenseLineWithCategory[];
  /** An account's transactions that can come again under new ids, or have. */
  getMovedTransactions(accountId: string): MovedTransaction[];
  /** An account's pending charges from its bank sync. */
  getPendingCharges(accountId: string): PendingCharge[];
}
