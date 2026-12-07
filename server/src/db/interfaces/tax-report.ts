// The tax summary (domains/taxes/taxes.ts): mortgages for the interest estimate,
// investment activity, and the year's transaction lines with their tax tags.
import type { TaxMortgageRow, TaxInvestmentActivity, TaxLineRow } from '../types/tax-report.ts';

export interface IReadonlyTaxReport {
  /** Every mortgage with its connection and details, by name. */
  getMortgagesByName(): TaxMortgageRow[];
  /** All investment activity, oldest first, with the account's name. */
  getInvestmentActivityOldestFirst(): TaxInvestmentActivity[];
  /** Transaction lines between two days (inclusive), newest first. */
  getTaggedLinesNewestFirst(from: string, to: string): TaxLineRow[];
}
