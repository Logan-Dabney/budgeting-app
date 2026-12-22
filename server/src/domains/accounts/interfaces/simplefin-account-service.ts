// What the owner decides about SimpleFIN accounts. SimplefinAccountService
// (../simplefin-account-service.ts) fills this.
import type { AccountRow } from '../../../db/types/account.ts';

export interface ISimplefinAccountService {
  /**
   * Says what a SimpleFIN account is: a key of SIMPLEFIN_ACCOUNT_KINDS. Only checking, savings and
   * cards keep transactions, so changing one to another kind deletes what was synced into it: a 409
   * says so unless `removeTransactions` is set. 404 for an account that isn't SimpleFIN's.
   */
  setAccountKind(accountId: string, kind: unknown, options?: { removeTransactions?: boolean }): AccountRow;
}
