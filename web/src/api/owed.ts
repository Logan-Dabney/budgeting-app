// Linking money that comes in to what you're owed.
import type { OwedPart, Payback } from '../../../shared/types/owed.ts';
import { api } from './client.ts';

type NewPayback = { transaction_id: string; amount: number } | { cash: true; amount: number; paid_on: string };

export const addPayback = (splitId: number, payback: NewPayback): Promise<OwedPart> =>
  api(`/owed/${splitId}/paybacks`, { method: 'POST', body: payback });

export const deletePayback = (id: number): Promise<OwedPart> => api(`/paybacks/${id}`, { method: 'DELETE' });

/** Takes a payment off a part it was linked to a moment ago. */
export async function undoPayback(splitId: number, transactionId: string): Promise<void> {
  const links: Payback[] = await api(`/transactions/${encodeURIComponent(transactionId)}/paybacks`);
  const link = links.find((p) => p.split_id === splitId);
  if (link) await deletePayback(link.id);
}

export const setOwedClosed = (splitId: number, closed: boolean): Promise<OwedPart> =>
  api(`/owed/${splitId}/closed`, { method: 'PUT', body: { closed } });

/** Whether a month's leftover was already divided up. False when that can't be read: it only decides a note. */
export async function isMonthPlanned(month: string): Promise<boolean> {
  try {
    const plan: { applied?: unknown[] } = await api(`/months/${month}/suggestions`);
    return (plan.applied?.length ?? 0) > 0;
  } catch {
    return false;
  }
}
