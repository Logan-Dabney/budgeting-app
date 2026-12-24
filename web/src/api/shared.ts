// Who owes whom between the people who share the app: a charge's share, and settling up.
import type { ShareBefore, ShareChange, SharedEntry, SharedPayment } from '../../../shared/types/shared-costs.ts';
import { api } from './client.ts';

/** Someone's part of a charge, as a percentage or an amount; person_id null stops sharing it. */
export type ShareBody =
  { person_id: null } | { person_id: number; percent: number } | { person_id: number; amount: number };

export const saveShare = (transactionId: string, body: ShareBody): Promise<ShareChange> =>
  api(`/transactions/${encodeURIComponent(transactionId)}/share`, { method: 'PUT', body });

/** Records that `from_id`, who owes the other, paid. */
export const settleUp = (
  personId: number,
  payment: { from_id: number; amount: number; paid_on: string },
): Promise<{ id: number }> => api(`/shared/${personId}/payments`, { method: 'POST', body: payment });

/** Takes a payment off, or stops sharing a charge: with what Undo needs, unless the charge is gone from the app. */
export const removeEntry = ({
  kind,
  id,
}: Pick<SharedEntry, 'kind' | 'id'>): Promise<{
  removed: number;
  before?: ShareBefore | null;
  payment?: SharedPayment;
}> => api(`/shared/${kind === 'payment' ? 'payments' : 'costs'}/${id}`, { method: 'DELETE' });

/** percent: their part when you split something the usual way. */
export const saveUsualSplit = (personId: number, percent: number): Promise<{ percent: number }> =>
  api(`/shared/${personId}/split`, { method: 'PUT', body: { percent } });

/** Undo of taking a payment off. */
export const restorePayment = (payment: SharedPayment): Promise<{ id: number }> =>
  api('/shared/payments/restore', { method: 'POST', body: payment });
