// Alerts and the weekly digest (domains/alerts/alerts.ts): the transaction scans behind
// budget, large-charge and digest alerts.
import type { LineCategory, ChargeWithCategory, ExpenseLineWithCategory } from '../types/alert-report.ts';

export interface IReadonlyAlertReport {
  /** Every transaction line between two days (inclusive), with its category. */
  getLineCategoriesBetween(from: string, to: string): LineCategory[];
  /** Whole transactions of at least that amount from that day on, except transfers. */
  getLargeChargesSince(minAmount: number, since: string): ChargeWithCategory[];
  /** Spending lines between two days (inclusive), with their category's name. */
  getExpenseLinesBetween(from: string, to: string): ExpenseLineWithCategory[];
}
