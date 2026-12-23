// Alerts and the weekly digest (domains/alerts/alert-service.ts): the transaction scans behind
// budget, large-charge, refund and digest alerts.
import type { LineCategory, ChargeWithCategory } from '../types/alert-report.ts';

export interface IReadonlyAlertReport {
  /** Every transaction line between two days (inclusive), with its category. */
  getLineCategoriesBetween(from: string, to: string): LineCategory[];
  /** Whole transactions of at least that amount from that day on, except transfers. */
  getLargeChargesSince(minAmount: number, since: string): ChargeWithCategory[];
  /** Posted refunds of at least that amount (a positive number) from that day on, on spending
   *  categories, except money linked to what someone owed you. */
  getRefundsSince(minAmount: number, since: string): ChargeWithCategory[];
}
