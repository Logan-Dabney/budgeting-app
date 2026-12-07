// The shapes TaxService takes and returns (../interfaces/tax-service.ts).
import type { TaxLineRow } from '../../../db/types/tax-report.ts';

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

/** Where a figure came from, as the CSV export labels it. */
export type TaxSource = 'auto' | 'you' | 'lender' | 'estimate' | 'entered';

/** What a transaction can be tagged as (TAX_TAGS). "group" decides where it's shown. */
export type TaxTag = { id: string; label: string; emoji: string; group: 'deduction' | 'paid' };

/** The tag that counts for a transaction, and who set it (null: no tag). */
export type EffectiveTaxTag = { tag: string | null; source: 'you' | 'auto' | null };

/** What autoTaxTag and effectiveTaxTag read of a transaction line. */
export type TaxTagTarget = Pick<
  TaxLineRow,
  | 'amount'
  | 'pending'
  | 'account_type'
  | 'merchant_name'
  | 'name'
  | 'plaid_category_primary'
  | 'plaid_category_detailed'
  | 'tax_tag'
>;

/** One tagged transaction line in the year. split_id, split_note and split_of only for a part of a split one. */
export type TaxItem = {
  transaction_id: string;
  date: string;
  name: string;
  description: string;
  account_name: string;
  amount: number;
  source: EffectiveTaxTag['source'];
  split_id?: number;
  split_note?: string | null;
  split_of?: number;
};

/** One tag's lines and total. */
export type TaxTagTotal = TaxTag & { total: number; count: number; items: TaxItem[] };

/** A dividend, interest or gain distribution at a brokerage. amount: cash into the account. */
export type InvestmentIncomeItem = {
  id: string;
  date: string;
  name: string;
  ticker: string | null;
  account_name: string;
  amount: number;
};

/** How long the shares in a sale were held; unknown without a cost, unknown_term when part of it is an average. */
export type SaleTerm = 'long' | 'short' | 'mixed' | 'unknown' | 'unknown_term';

/** One sale in the year, with its gain worked out first in, first out. */
export type RealizedSale = {
  id: string;
  date: string;
  ticker: string | null;
  name: string;
  account_name: string;
  quantity: number;
  proceeds: number;
  cost_basis: number | null;
  gain: number | null;
  term: SaleTerm;
  long_term_gain: number | null;
  short_term_gain: number | null;
};

/** Dividends, interest and sales in taxable brokerage accounts in a year. */
export type InvestmentIncome = {
  dividends: { total: number; qualified: number; items: (InvestmentIncomeItem & { qualified: boolean | null })[] };
  interest: { total: number; items: InvestmentIncomeItem[] };
  gain_distributions: { total: number; items: (InvestmentIncomeItem & { term: 'long' | 'short' })[] };
  sales: {
    proceeds: number;
    gain: number;
    short_term: number;
    long_term: number;
    unknown_count: number;
    items: RealizedSale[];
  };
  tax_advantaged_accounts: string[];
};

/** The year as the Taxes screen shows it (and the CSV export lists it). */
export type TaxSummary = {
  year: number;
  is_current_year: boolean;
  filing_status: string;
  deductions: {
    mortgage_interest: {
      total: number | null;
      entered: number | null;
      estimate: number | null;
      mortgages: MortgageInterest[];
    };
    property_tax: {
      total: number;
      entered: number | null;
      from_transactions: number;
      escrow_paid: number | null;
      items: TaxItem[];
    };
    state_local_tax: TaxTagTotal;
    charity: TaxTagTotal;
    medical: TaxTagTotal;
    hsa: TaxTagTotal;
  };
  paid: { federal_tax: TaxTagTotal };
  income: InvestmentIncome & { bank_interest: { total: number; items: TaxItem[] } };
  comparison: {
    standard: number;
    standard_year: number;
    itemized: number;
    salt_paid: number;
    salt_cap: number;
    salt_capped: boolean;
    likely: 'itemize' | 'standard';
    difference: number;
    charity_without_itemizing: number | null;
  };
  tags: TaxTag[];
};
