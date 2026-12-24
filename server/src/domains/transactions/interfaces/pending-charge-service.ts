// What you set on a pending charge, moved to the posted one that replaces it.
// The same for a transaction imported from a file that the bank then sends.
// PendingChargeService (../pending-charge-service.ts) fills this.

import type { ImportedTwinQuery } from '../../../db/types/transaction.ts';

export interface IPendingChargeService {
  /**
   * For each new transaction that takes a pending one's place (`pending_transaction_id`), moves
   * what you set on the pending one. Call it with both saved, before the pending one is deleted
   * and before the rules sort. What is already set on the posted one wins.
   */
  movePicksToPosted(added: { transaction_id: string; pending_transaction_id?: string | null }[]): void;
  /**
   * For each posted transaction a bank sync added that a file import had already added: everything
   * you set on it and what it paid back move to the bank's copy, and the imported row is deleted. Hidden
   * and a category you checked move only when the names match too. Call it with the
   * bank's copies saved.
   */
  replaceImportedTwins(added: ImportedTwinQuery[]): void;
  /** Deletes what the bank no longer sends, after the two above moved what was set on it. */
  removeTransactions(transactionIds: string[]): void;
}
