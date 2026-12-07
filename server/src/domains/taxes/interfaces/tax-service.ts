// The tax helper: tags on transactions, what you entered from your forms, and the year added
// up. TaxService (../tax-service.ts) fills these.
import type { TaxSettings, TaxSettingsBody, MortgageInterest, TaxSummary } from '../types/tax.ts';

export interface IReadonlyTaxService {
  getTaxSettings(year: number): TaxSettings;
  getMortgageInterest(year: number, today: string): MortgageInterest[];
  getTaxSummary(year: number, today: string): TaxSummary;
}

export interface ITaxService extends IReadonlyTaxService {
  /** A TAX_TAGS id, 'none' (not tax-related), or null to let the app decide again. 400 for an unknown tag. */
  setTaxTag(transactionId: string, tag: string | null): void;
  /** setTaxTag for the app: 404 when there is no such transaction. */
  tagTransaction(transactionId: string, tag: string | null): void;
  /** A number from your 1098 or tax bill replaces the estimate for that year; null goes back to it. */
  saveTaxSettings(year: number, body?: TaxSettingsBody): TaxSettings;
}
