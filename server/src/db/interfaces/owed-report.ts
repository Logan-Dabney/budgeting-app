// Money you're owed back: the open parts, what paid them, and what month end makes of them.
import type { MonthOwed, OwedPart, Payback } from '../../../../shared/types/owed.ts';
import type { OwedPartWithMoneyIn } from '../types/owed-report.ts';

export interface IReadonlyOwedReport {
  /** Parts you still expect money for, on charges that aren't hidden. */
  getOpenOwedPartsOldestFirst(): OwedPart[];
  /** Parts paid in full or that you stopped expecting, on charges that aren't hidden. */
  getSettledOwedPartsNewestFirst(limit: number): OwedPart[];
  /** One owed part, open or not, also of a charge only one person sees. */
  getOwedPart(splitId: number): OwedPart | undefined;
  /** Paybacks on the transaction's own parts, and the ones it pays, where this person sees both the charge and the payment. */
  getPaybacksOfTransactionOldestFirst(transactionId: string, viewerId: number): Payback[];
  /**
   * Each open part with each payment you could link to it: posted, not hidden or split, not used up, not
   * linked to that part already, and from `daysBefore` days before the charge on.
   */
  getOpenPartsWithMoneyIn(daysBefore: number): OwedPartWithMoneyIn[];
  /** Payments that pay back more than they are worth now, after a sync changed them, and by how much. */
  getOverspentPayments(): { transaction_id: string; excess: number }[];
  /**
   * What owed money does to the month with these first and last days (see MonthOwed), and how much of
   * held_back is in categories that rolled over then.
   */
  getMonthOwed(from: string, to: string): MonthOwed & { held_in_rollover: number };
}
