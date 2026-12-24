// What stays of a private account once it is deleted. FormerAccountService (../former-account-service.ts) fills this.
import type { AccountRow } from '../../../db/types/account.ts';

export interface IFormerAccountService {
  /**
   * Before a private account is deleted: what everyone saw of it moves to an account nobody sees, "Sam's former
   * account", so past months stay as they were. It is as private as the first one, so it is in no bill, forecast or
   * net worth either, and the charts can still say why net worth dropped. Nothing is kept of an account that nobody
   * else ever saw anything of. Inside the caller's transaction.
   */
  keepSharedHistory(account: AccountRow): void;
}
