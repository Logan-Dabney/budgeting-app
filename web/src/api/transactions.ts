// Changing several transactions at once and undoing it, and checking the categories the app picked.
import type { BulkChange, BulkFields, CheckedCategory, TransactionBefore } from '../../../shared/types/transactions.ts';
import { api } from './client.ts';

/** The same change to every one of them, all saved together or not at all. */
export const changeTransactions = (ids: string[], change: BulkFields): Promise<BulkChange> =>
  api('/transactions', { method: 'PATCH', body: { ids, ...change } });

/** What Undo needs to know about a transaction, as the list showed it before the change. */
type ShownTransaction = {
  transaction_id: string;
  category_id: number | null;
  category_source: string | null;
  fund_id: number | null;
  fund_source: string | null;
  tax_tag_set: string | null;
  hidden: number;
};

/**
 * What Undo sends back. Which transactions and fields changed comes from the server's `before`; what
 * they were comes from the list you picked them from. The two differ when a Save went through but its
 * answer got lost: saving again finds them already changed.
 */
export function undoList(before: TransactionBefore[], shown: ShownTransaction[]): TransactionBefore[] {
  const byId = new Map(shown.map((t) => [t.transaction_id, t]));
  return before.map((b) => {
    const t = byId.get(b.transaction_id);
    if (!t) return b;
    return {
      transaction_id: b.transaction_id,
      ...('category_id' in b && { category_id: t.category_source === 'user' ? t.category_id : null }),
      ...('fund_id' in b && { fund_id: t.fund_source === 'user' ? t.fund_id : ('auto' as const) }),
      ...('tax_tag' in b && { tax_tag: t.tax_tag_set }),
      ...('hidden' in b && { hidden: Boolean(t.hidden) }),
      // The server's word: someone else may have shared it since the list loaded.
      ...('share' in b && { share: b.share }),
    };
  });
}

/** Undo: puts each one back as `undoList` says it was. */
export const restoreTransactions = (transactions: TransactionBefore[]): Promise<{ restored: number }> =>
  api('/transactions/restore', { method: 'POST', body: { transactions } });

/** Undo of sharing one, or of stopping: fails when it can't go back any more. */
export async function restoreShare(before: TransactionBefore): Promise<void> {
  const { restored } = await restoreTransactions([before]);
  if (!restored) throw new Error('how it is shared, or whose account it is on, has changed since');
}

/** These categories are right (or null: not checked after all), as you saw them. */
export const saveChecked = (transactions: CheckedCategory[]): Promise<{ saved: number }> =>
  api('/transactions/checked', { method: 'PUT', body: { transactions } });
