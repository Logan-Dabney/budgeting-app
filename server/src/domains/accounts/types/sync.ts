// The shapes SyncService takes and returns (../interfaces/sync-service.ts).
import type { AccountBase, TransactionsSyncResponse } from 'plaid/legacy';

/**
 * What one connection's sync did: counts for a bank, a brokerage or a lender, `removed` when the
 * connection went while it waited, or the error recorded on it.
 */
export type SyncResult = Record<string, unknown>;

/** Every page of /transactions/sync from a cursor: the changes, the accounts and the cursor to keep. */
export type TransactionChanges = {
  added: TransactionsSyncResponse['added'];
  modified: TransactionsSyncResponse['modified'];
  removed: TransactionsSyncResponse['removed'];
  accounts: AccountBase[];
  nextCursor: string;
  /** Plaid has sent all the past transactions it will, not only the first 30 days or so. */
  historyComplete: boolean;
};
