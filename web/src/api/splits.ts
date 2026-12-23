// Saving a transaction's parts: its split, and who owes you some of it.
import type { SplitPart, SplitPartInput } from '../types/splits.ts';
import { api } from './client.ts';

/**
 * Save a transaction's parts; [] removes the split. `was` is the parts it has now: the server refuses to
 * drop one someone owes you unless it's named, so the ones left out on purpose are.
 */
export async function saveSplits(
  transactionId: string,
  parts: SplitPartInput[],
  was: SplitPart[] = [],
): Promise<SplitPart[]> {
  const removed = was.filter((s) => s.owed_by && !parts.some((p) => p.id === s.id)).map((s) => s.id);
  const res: { splits?: SplitPart[] } = await api(`/transactions/${encodeURIComponent(transactionId)}/splits`, {
    method: 'PUT',
    body: { splits: parts, ...(removed.length ? { removed_owed: removed } : {}) },
  });
  return res.splits ?? [];
}

/** Undo: put back the parts a transaction had, with what you had stopped expecting. `now` is what it has now. */
export async function restoreSplits(transactionId: string, parts: SplitPart[], now: SplitPart[] = []): Promise<void> {
  const saved = await saveSplits(
    transactionId,
    parts.map(({ id, category_id, amount, note, tax_tag, fund_id, owed_by }) => ({
      id,
      category_id,
      amount,
      note,
      tax_tag,
      fund_id,
      owed_by,
    })),
    now,
  );
  for (const [i, p] of parts.entries()) {
    if (p.owed_closed_on && saved[i] && !saved[i].owed_closed_on)
      await api(`/owed/${saved[i].id}/closed`, { method: 'PUT', body: { closed: true } });
  }
}
