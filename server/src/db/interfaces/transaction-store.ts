// The transactions table, its transaction_notes and its tax_tags. Each caller writes only its own columns: a Plaid sync
// never touches the category or fund you picked, the category sorter never
// touches funds, and so on. Callers: domains/accounts/sync-service.ts,
// domains/transactions/*, domains/funds/fund-service.ts, domains/taxes/tax-service.ts,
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
  TransactionNote,
  ExistingTransaction,
  ImportedTransaction,
  ImportedTwinQuery,
} from '../types/transaction.ts';

export interface IReadonlyTransactionStore {
  hasTransaction(transactionId: string): boolean;
  getTransactionById(transactionId: string): TransactionRow | undefined;
  /** The date of the oldest one everyone sees, null when there are none. */
  getFirstSharedTransactionDate(): string | null;
  /** The same, with their own private accounts. */
  getFirstTransactionDateSeenBy(viewerId: number): string | null;
  /** Whether everyone sees it (shared_transactions). */
  isSharedTransaction(transactionId: string): boolean;
  /** Whether everyone sees any of an account's transactions, also of a private one. */
  hasSharedTransactionsOf(accountId: string): boolean;
  /** A private account's posted ones that may be the bank's copy of an imported one everyone sees: kept apart until now. */
  getTransactionsHeldFromTwins(accountId: string): ImportedTwinQuery[];
  /** Whole transactions everyone sees between two days (inclusive), hidden ones left out. */
  getSharedTransactionsBetween(from: string, to: string): TransactionDay[];
  /** Every transaction everyone sees (the rule preview). */
  getSharedTransactions(): TransactionRow[];
  /** Every transaction whose category you didn't pick by hand, except sorted ones someone owes you for. */
  getTransactionsWithoutHandPickedCategory(): CategorizeCandidate[];
  /** Every transaction everyone sees whose category you picked by hand, except charges someone owes you for. */
  getSharedTransactionsWithHandPickedCategory(): HandPicked[];
  /** Your note and name for it; undefined when you set neither. */
  getTransactionNote(transactionId: string): TransactionNote | undefined;
  /** The tax tag you set yourself ('none' is one too); null when you set none. */
  getTransactionTaxTag(transactionId: string): string | null;
  /** Every transaction whose fund you didn't pick by hand. */
  getTransactionsWithoutHandPickedFund(): FundCandidate[];
  getTransactionFund(transactionId: string): TransactionFund | undefined;
  /** The oldest date a bank sync brought in for this account (imports left out), null when none. */
  getFirstSyncedTransactionDate(accountId: string): string | null;
  /** Every transaction of one account between two days (inclusive), hidden ones too. */
  getAccountTransactionsBetween(accountId: string, from: string, to: string): ExistingTransaction[];
  /** How many of an account's transactions a bank sync brought in, not an import. */
  countSyncedTransactions(accountId: string): number;
  /**
   * The row a file import already added for a transaction a bank sync brings in: the same account and
   * amount, at most `days` apart. With `sameName`, the oldest one whose name is the bank's or a part
   * of it (or the other way round); without, the one closest in date.
   */
  getImportedTwinId(transaction: ImportedTwinQuery, options: { days: number; sameName: boolean }): string | undefined;
}

export interface ITransactionStore extends IReadonlyTransactionStore {
  /** Adds the transaction, or updates Plaid's columns and keeps your category, fund and hidden. */
  upsertSyncedTransaction(transaction: SyncedTransaction): void;
  /** A row from a bank file; one whose id is already there is left as it is. */
  insertImportedTransaction(transaction: ImportedTransaction): void;
  deleteTransaction(transactionId: string): void;
  /** Everything a bank sync brought into the account; what you imported stays. */
  deleteSyncedTransactions(accountId: string): void;
  setTransactionHidden(transactionId: string, hidden: boolean): void;
  /** Both at once; both null removes the note row. */
  setTransactionNote(transactionId: string, note: TransactionNote): void;
  /** The tax tag you set yourself; null goes back to the app's guess. */
  setTransactionTaxTag(transactionId: string, tag: string | null): void;
  /**
   * An account becomes private: what it has from before that day stays as everyone saw it, and so does a payment
   * linked to what it pays back. null: everyone sees the account again, so nothing is marked.
   */
  setStaysShared(accountId: string, before: string | null): void;
  /** Before someone is removed, and with them what they shared: the charges from private accounts stay seen. */
  keepTransactionsSharedWith(personId: number): void;
  /** Before a private account is deleted, and what is shared from it with it: those charges stay seen. */
  keepSharedChargesOf(accountId: string): void;
  /** What stays shared of a private account goes to another one, just as private. */
  moveSharedTransactions(fromId: string, toId: string): void;
  /** You looked at the category the app picked, and it is right; null: not checked. */
  setCheckedCategory(transactionId: string, categoryId: number | null): void;
  /**
   * A pending charge posted under a new id: its note, name, hidden, tax tag, and the category you
   * picked or checked fill any the posted one lacks.
   */
  copyDetailsToPosted(pendingId: string, postedId: string): void;
  /** source 'user' is your own pick from Activity. */
  setTransactionCategory(transactionId: string, categoryId: number | null, source: CategorySource): void;
  /** Hands one transaction back to automatic sorting. */
  releaseCategoryPick(transactionId: string): void;
  /** Hands back every transaction left without a category (its category was deleted). */
  releaseCategoryPicksWithoutCategory(): void;
  /** Every transaction in these funds, picked by hand or by a rule, goes back to no source (before the funds are deleted). */
  clearFundSourcesForFunds(fundIds: number[]): void;
  /** source 'user' is your own pick; null fund and source let the rules choose again. */
  setTransactionFund(transactionId: string, fundId: number | null, source: FundSource | null): void;
  /** Sets the fund unless you picked one by hand. */
  setTransactionFundUnlessPickedByHand(transactionId: string, fundId: number | null, source: FundSource | null): void;
}
