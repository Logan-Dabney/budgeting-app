// The Accounts screen (api/accounts.ts, domains/accounts/manual-account-service.ts): accounts
// with their connection, accounts you enter yourself with their mortgage and
// home details, and holdings with their account's name.
import type { AccountWithLink, ManualAccountRow, HoldingWithAccountName } from '../types/account-report.ts';

export interface IReadonlyAccountReport {
  /** The accounts this person sees, their own private ones too, with their connection, by institution then name. */
  getAccountsWithLinksByInstitution(viewerId: number): AccountWithLink[];
  /** The accounts everyone sees, the same way. */
  getSharedAccountsWithLinksByInstitution(): AccountWithLink[];
  /** The accounts entered by hand that this person sees, by name. */
  getManualAccountsByName(viewerId: number): ManualAccountRow[];
  /** One account you entered yourself; undefined for a linked one. */
  getManualAccountById(accountId: string): ManualAccountRow | undefined;
  /** Every holding of the accounts everyone sees, with its account's name, largest first. */
  getSharedHoldingsWithAccountNameLargestFirst(): HoldingWithAccountName[];
}
