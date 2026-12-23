// Money you're owed back: the open parts, what paid them, and what month end makes of them.
import type { MonthOwed, OwedPart, Payback } from '../../../../shared/types/owed.ts';

export interface IReadonlyOwedReport {
  /** Parts you still expect money for, on charges that aren't hidden. */
  getOpenOwedPartsOldestFirst(): OwedPart[];
  /** One owed part, open or not. */
  getOwedPart(splitId: number): OwedPart | undefined;
  /** Paybacks on the transaction's own parts, and the ones it pays. */
  getPaybacksOfTransactionOldestFirst(transactionId: string): Payback[];
  /** Payments that pay back more than they are worth now, after a sync changed them, and by how much. */
  getOverspentPayments(): { transaction_id: string; excess: number }[];
  /**
   * What owed money does to the month with these first and last days (see MonthOwed), and how much of
   * held_back is in categories that rolled over then.
   */
  getMonthOwed(from: string, to: string): MonthOwed & { held_in_rollover: number };
}
