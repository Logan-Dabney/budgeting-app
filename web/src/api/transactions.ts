// Changing several transactions at once, and undoing it.
import type { BulkChange, BulkFields, TransactionBefore } from '../../../shared/types/transactions.ts';
import { api } from './client.ts';

/** The same change to every one of them, all saved together or not at all. */
export const changeTransactions = (ids: string[], change: BulkFields): Promise<BulkChange> =>
  api('/transactions', { method: 'PATCH', body: { ids, ...change } });

/** Undo: puts each one back as the change's `before` says it was. */
export const restoreTransactions = (transactions: TransactionBefore[]): Promise<{ restored: number }> =>
  api('/transactions/restore', { method: 'POST', body: { transactions } });
