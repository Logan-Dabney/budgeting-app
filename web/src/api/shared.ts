// Who owes whom between the people who share the app: a charge's share, and settling up.
import type { CostShare } from '../../../shared/types/shared-costs.ts';
import { api } from './client.ts';

/** Someone's part of a charge, as a percentage or an amount; person_id null stops sharing it. */
export type ShareBody =
  { person_id: null } | { person_id: number; percent: number } | { person_id: number; amount: number };

export const saveShare = (transactionId: string, body: ShareBody): Promise<{ share: CostShare | null }> =>
  api(`/transactions/${encodeURIComponent(transactionId)}/share`, { method: 'PUT', body });

/** What sends a charge back to being shared as it was, seen by `myId`. */
export const bodyOfShare = (share: CostShare | null | undefined, myId: number | undefined): ShareBody => {
  if (!share) return { person_id: null };
  const person_id = share.paid_by === myId ? share.owed_by : share.paid_by;
  return share.percent === null
    ? { person_id, amount: share.fixed_amount ?? 0 }
    : { person_id, percent: share.percent };
};

/** Records that whoever owes the other paid. */
export const settleUp = (personId: number, payment: { amount: number; paid_on: string }): Promise<{ saved: true }> =>
  api(`/shared/${personId}/payments`, { method: 'POST', body: payment });

/** Takes a payment off, or stops sharing a charge, also one that is gone from the app. */
export const removeEntry = ({ kind, id }: { kind: 'cost' | 'payment'; id: number }): Promise<{ removed: number }> =>
  api(`/shared/${kind === 'payment' ? 'payments' : 'costs'}/${id}`, { method: 'DELETE' });

/** percent: their part when you split something the usual way. */
export const saveUsualSplit = (personId: number, percent: number): Promise<{ percent: number }> =>
  api(`/shared/${personId}/split`, { method: 'PUT', body: { percent } });
