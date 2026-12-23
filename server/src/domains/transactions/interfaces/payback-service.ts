// Money you're owed back: linking what came in to the parts of charges it pays.
// PaybackService (../payback-service.ts) fills this.
import type { OwedPart, PaybackMatch } from '../../../../../shared/types/owed.ts';

export interface IReadonlyPaybackService {
  /**
   * Money that came in and may be what someone owes you: the same amount as an open part, or their name in
   * it. Best guess first; a payment or a part can be in several.
   */
  getPaybackMatches(): PaybackMatch[];
}

export interface IPaybackService extends IReadonlyPaybackService {
  /**
   * Links a payment to an owed part: { transaction_id, amount? } for money that came into an account,
   * { cash: true, amount?, paid_on? } for cash. Without an amount it is as much as fits. Returns the
   * part. 404 or 400.
   */
  addPayback(splitId: unknown, body: Record<string, unknown> | undefined, today: string): OwedPart;
  /** After a sync: a payment that got smaller pays back less, so the rest is owed again. The newest links give way first. */
  fitPaybacksToPayments(): void;
  /** Unlinks a payment: the part is owed again. Returns the part. 404. */
  deletePayback(id: unknown): OwedPart;
  /** true: stop expecting what is left, so it counts as your spending. false: expect it again. 404 or 400. */
  setOwedClosed(splitId: unknown, closed: unknown, today: string): OwedPart;
}
