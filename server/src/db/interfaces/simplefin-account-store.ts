// The simplefin_accounts table: SimpleFIN's own ids for each account and how far it is synced.
// Callers: domains/accounts/simplefin-sync-service.ts and simplefin-account-service.ts.
import type { SimplefinAccountRow } from '../types/simplefin.ts';

export interface ISimplefinAccountStore {
  getSimplefinAccountById(accountId: string): SimplefinAccountRow | undefined;
  getSimplefinAccounts(): SimplefinAccountRow[];
  insertSimplefinAccount(account: Pick<SimplefinAccountRow, 'account_id' | 'conn_id' | 'remote_id'>): void;
  /** Everything but its ids. */
  updateSimplefinAccount(account: Omit<SimplefinAccountRow, 'conn_id' | 'remote_id'>): void;
}
