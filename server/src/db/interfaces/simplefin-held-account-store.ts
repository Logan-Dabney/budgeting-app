// The simplefin_held_accounts table: accounts waiting for "is this the same one?". Callers:
// domains/accounts/simplefin-sync-service.ts and simplefin-account-service.ts.
import type { SimplefinHeldAccountRow } from '../types/simplefin-held-account.ts';

export interface ISimplefinHeldAccountStore {
  getHeldAccounts(): SimplefinHeldAccountRow[];
  getHeldAccountById(heldId: string): SimplefinHeldAccountRow | undefined;
  insertHeldAccount(account: SimplefinHeldAccountRow): void;
  /** The owner said it is another account. */
  markHeldAccountNew(heldId: string): void;
  deleteHeldAccount(heldId: string): void;
  /** Those with no answer yet: each sync makes that list again. */
  deleteWaitingAccounts(): void;
}
