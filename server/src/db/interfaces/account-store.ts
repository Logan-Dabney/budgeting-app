// The accounts table: linked accounts and the ones you enter yourself. Plaid
// sync writes Plaid's columns only, so the rate, payment and note you typed in
// stay. Callers: domains/accounts/*, the sample data, net worth, the
// cash forecast, the home summary, the monthly report and taxes.
import type {
  AccountRow,
  AccountType,
  AccountTypeChange,
  AccountMadePrivate,
  SyncedAccount,
  LenderTerms,
  ManualAccountFields,
  NewManualAccount,
} from '../types/account.ts';

export interface IReadonlyAccountStore {
  hasAccount(accountId: string): boolean;
  getAccountById(accountId: string): AccountRow | undefined;
  /** Of the accounts everyone sees, as the other getShared methods. */
  countSharedAccounts(): number;
  /** In no set order (net worth). */
  getSharedAccounts(): AccountRow[];
  /** The ids of a connection's accounts. */
  getAccountIdsForLink(itemId: string): string[];
  /** The ones only this person sees. */
  getPrivateAccountsOf(personId: number): AccountRow[];
  /** Accounts that became private after that day and up to `to`, oldest first. One private from the start isn't there. */
  getAccountsMadePrivate(after: string, to: string): AccountMadePrivate[];
  /** Shared accounts of one type or any of several, and of one subtype when given, in no set order. */
  getSharedAccountsOfType(type: AccountType | readonly AccountType[], subtype?: string): AccountRow[];
}

export interface IAccountStore extends IReadonlyAccountStore {
  /**
   * Plaid's columns only: the rate, payment and note you typed in stay. A new one was added by whoever linked
   * its bank, and only they see it when they said so (items.new_accounts_private). One in skipped_accounts isn't added. */
  upsertSyncedAccount(itemId: string, account: SyncedAccount): void;
  /** The lender's rate, minimum and due date (marked as from Plaid); null leaves what's there. */
  setLenderTerms(accountId: string, terms: LenderTerms): void;
  /** Some lenders report a mortgage as a generic loan. */
  markAccountAsMortgage(accountId: string): void;
  insertManualAccount(accountId: string, itemId: string, account: NewManualAccount): void;
  updateManualAccount(accountId: string, account: ManualAccountFields): void;
  /** Manual accounts only: a linked account is left alone. Returns how many rows went (0 or 1). */
  deleteManualAccount(accountId: string): number;
  /** One account of a connection, with its transactions. The rest of the connection stays. */
  deleteAccount(accountId: string): void;
  /** The rate and minimum you typed in, for any card or loan, linked or manual. */
  setDebtTerms(accountId: string, interestRate: number | null, minPayment: number | null): void;
  /** A balance the app keeps current for you: manual mortgages from payments, homes from RentCast. */
  setAccountBalance(accountId: string, balance: number): void;
  /** Another type for an account that comes without one (SimpleFIN), with its balance as that type counts it. */
  setAccountType(accountId: string, change: AccountTypeChange): void;
  /** When it came into the app (UTC, 'YYYY-MM-DD HH:MM:SS'). A new account has it already; the sample data sets the past. */
  setAccountAddedAt(accountId: string, addedAt: string): void;
  /** Whose it is; null = everyone's. */
  setAccountPerson(accountId: string, personId: number | null): void;
  /** Only this person sees it from that day on, and it is theirs. */
  setAccountPrivate(accountId: string, personId: number, privateFrom: string): void;
  /** Everyone sees all of it again. */
  shareAccount(accountId: string): void;
  /** The ones `from` added count as added by `to`, for when `from` is removed. Not their private ones. */
  reassignAddedAccounts(from: number, to: number): void;
  /** JSON: the CSV column layout an import used, for this account's next file. */
  setImportColumnMap(accountId: string, columnMap: string): void;
}
