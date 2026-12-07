// The tax summary (domains/taxes/tax-service.ts): investment activity, and the year's transaction lines with their tax tags.
import type { TaxInvestmentActivity, TaxLineRow } from '../types/tax-report.ts';

export interface IReadonlyTaxReport {
  /** All investment activity, oldest first, with the account's name. */
  getInvestmentActivityOldestFirst(): TaxInvestmentActivity[];
  /** Transaction lines between two days (inclusive), newest first. */
  getTaggedLinesNewestFirst(from: string, to: string): TaxLineRow[];
}
