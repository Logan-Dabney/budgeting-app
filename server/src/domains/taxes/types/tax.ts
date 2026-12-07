// The shapes TaxService takes and returns (../interfaces/tax-service.ts).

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
