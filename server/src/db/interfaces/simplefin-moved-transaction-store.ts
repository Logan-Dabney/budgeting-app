// The simplefin_moved_transactions table: transactions that can come again under new ids. Reads are in
// the transactions report. Callers: domains/accounts/simplefin-sync-service.ts and
// simplefin-account-service.ts.

import type { MovedTransactionMatch } from '../types/simplefin-moved-transaction.ts';

export interface ISimplefinMovedTransactionStore {
  /** The account has new ids: each posted transaction its bank sync brought in can come again under one. */
  insertMovedTransactions(accountId: string): void;
  /** It came again, under its own new id. */
  setMovedTransactionNewId(match: MovedTransactionMatch): void;
}
