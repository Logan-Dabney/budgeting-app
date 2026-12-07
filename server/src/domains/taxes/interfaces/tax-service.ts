// The tax helper: tags on transactions, what you entered from your forms, and the year added
// up. TaxService (../tax-service.ts) fills these.

/** Your filing status, and the numbers you entered from your forms for a year (null: use the estimate). */
export type TaxSettings = {
  filing_status: string;
  mortgage_interest: number | null;
  property_tax: number | null;
};

/** What the Taxes screen saves; amounts may arrive as strings, null or '' clears one. */
export type TaxSettingsBody = {
  filing_status?: string;
  mortgage_interest?: number | string | null;
  property_tax?: number | string | null;
};

/** Interest paid on one mortgage in a year: from the lender, or estimated from the payments. */
export type MortgageInterest = {
  account_id: string;
  name: string;
  payments: number;
  escrow_paid: number | null;
  amount: number | null;
  source: 'lender' | 'estimate';
  needs_rate?: boolean;
};

/** The year as the Taxes screen shows it (and the CSV export lists it). */
export type TaxSummary = {
  year: number;
  is_current_year: boolean;
  filing_status: string;
  deductions: Record<string, unknown>;
  paid: Record<string, unknown>;
  income: Record<string, unknown>;
  comparison: Record<string, unknown>;
  tags: unknown[];
};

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
