// The simplefin_accounts table: SimpleFIN's own ids for each account and how far it is synced.
// Callers: domains/accounts/simplefin-sync-service.ts and simplefin-account-service.ts.
import type {
  NewSimplefinAccount,
  RejoinedSimplefinAccount,
  SimplefinAccountPosition,
  SimplefinAccountRow,
} from '../types/simplefin.ts';

export interface ISimplefinAccountStore {
  getSimplefinAccountById(accountId: string): SimplefinAccountRow | undefined;
  getSimplefinAccounts(): SimplefinAccountRow[];
  insertSimplefinAccount(account: NewSimplefinAccount): void;
  /** How far it is synced and what is wrong with it. */
  updateSimplefinAccount(account: SimplefinAccountPosition): void;
  /** It came back under new ids: it is no longer missing, and how far it was synced stays. */
  rejoinSimplefinAccount(account: RejoinedSimplefinAccount): void;
}
