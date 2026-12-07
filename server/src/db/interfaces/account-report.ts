// The Accounts screen (api/accounts.ts, domains/accounts/manual-account-service.ts): accounts
// with their connection, accounts you enter yourself with their mortgage and
// home details, and holdings with their account's name.
import type { AccountWithLink, ManualAccountRow, HoldingWithAccountName } from '../types/account-report.ts';

export interface IReadonlyAccountReport {
  /** Every account with its connection, by institution then name. */
  getAccountsWithLinksByInstitution(): AccountWithLink[];
  /** Accounts you entered yourself, by name. */
  getManualAccountsByName(): ManualAccountRow[];
  /** One account you entered yourself; undefined for a linked one. */
  getManualAccountById(accountId: string): ManualAccountRow | undefined;
  /** Every holding with its account's name, largest first. */
  getHoldingsWithAccountNameLargestFirst(): HoldingWithAccountName[];
}
