// The transactions table. Each caller writes only its own columns: a Plaid sync
// never touches the category or fund you picked, the category sorter never
// touches funds, and so on. Callers: domains/accounts/sync.ts,
// domains/transactions/*, domains/funds/funds.ts, domains/taxes/taxes.ts,
// forecasts, alerts and the bill calendar.
import type {
  TransactionRow,
  SyncedTransaction,
  CategorySource,
  FundSource,
  CategorizeCandidate,
  HandPicked,
  FundCandidate,
  TransactionFund,
  TransactionDay,
} from '../types/transaction.ts';

export interface IReadonlyTransactionStore {
  hasTransaction(transactionId: string): boolean;
  getTransactionById(transactionId: string): TransactionRow | undefined;
  /** The oldest transaction's date, null when there are none. */
  getFirstTransactionDate(): string | null;
  /** Whole transactions between two days (inclusive). */
  getTransactionsBetween(from: string, to: string): TransactionDay[];
  /** Every transaction (the rule preview). */
  getAllTransactions(): TransactionRow[];
  /** Every transaction whose category you didn't pick by hand. */
  getTransactionsNotCategorizedByHand(): CategorizeCandidate[];
  /** Every transaction whose category you picked by hand. */
  getTransactionsCategorizedByHand(): HandPicked[];
  /** Other transactions the words match that sit in another category and weren't picked by hand. */
  countOtherMatchingTransactions(transactionId: string, categoryId: number, pattern: string): number;
  /** Every transaction whose fund you didn't pick by hand. */
  getTransactionsWithoutHandPickedFund(): FundCandidate[];
  getTransactionFund(transactionId: string): TransactionFund | undefined;
  /** The fund you picked by hand, if you did. */
  getHandPickedTransactionFund(transactionId: string): TransactionFund | undefined;
  /** Transactions whose fund is this one (null: no fund). */
  countTransactionsInFund(fundId: number | null): number;
}

export interface ITransactionStore extends IReadonlyTransactionStore {
  /** Adds the transaction, or updates Plaid's columns and keeps your category and fund. */
  upsertSyncedTransaction(transaction: SyncedTransaction): void;
  deleteTransaction(transactionId: string): void;
  /** source 'user' is your own pick from Activity. */
  setTransactionCategory(transactionId: string, categoryId: number | null, source: CategorySource): void;
  /** Hands one transaction back to automatic sorting. */
  releaseCategoryPick(transactionId: string): void;
  /** Hands back every transaction left without a category (its category was deleted). */
  releaseCategoryPicksWithoutCategory(): void;
  /** Transactions from these funds go back to no source (before the funds are deleted). */
  releaseFundPicksFrom(fundIds: number[]): void;
  /** source 'user' is your own pick; null fund and source let the rules choose again. */
  setTransactionFund(transactionId: string, fundId: number | null, source: FundSource | null): void;
  /** Sets the fund unless you picked one by hand. */
  setTransactionFundUnlessPickedByHand(transactionId: string, fundId: number | null, source: FundSource | null): void;
}
