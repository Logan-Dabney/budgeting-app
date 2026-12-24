// What the owner decides about SimpleFIN accounts. SimplefinAccountService
// (../simplefin-account-service.ts) fills this.
import type { HeldAccount, SimplefinKindOption } from '../../../../../shared/types/simplefin.ts';
import type { AccountRow } from '../../../db/types/account.ts';
import type { SyncResult } from '../types/sync.ts';

export interface ISimplefinAccountService {
  /**
   * Says what a SimpleFIN account is: a key of SIMPLEFIN_ACCOUNT_KINDS. Only checking, savings and
   * cards keep transactions, so changing one to another kind deletes what was synced into it: a 409
   * says so unless `removeTransactions` is set. 404 for an account that isn't SimpleFIN's.
   */
  setAccountKind(accountId: string, kind: unknown, options?: { removeTransactions?: boolean }): AccountRow;
  /** What a SimpleFIN account can be. */
  getAccountKinds(): SimplefinKindOption[];
  /** For whoever linked SimpleFIN (nobody else gets any): accounts that may be ones that stopped coming, each with those it can be, the likeliest first. */
  getHeldAccounts(personId: number): HeldAccount[];
  /**
   * The answer of whoever linked it for a waiting account: the account it is, which carries on with its history, or
   * null when it is another one. Syncs right away. 404 when it no longer waits, or for anyone else.
   */
  answerHeldAccount(heldId: string, accountId: string | null, personId: number): Promise<SyncResult>;
  /** Removes one account SimpleFIN stopped sending, with its transactions. 409 while it still sends it. */
  removeMissingAccount(accountId: string, today: string): void;
}
