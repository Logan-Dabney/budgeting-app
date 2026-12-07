// What the tax report returns (db/reports/tax-report.ts).
import type { LinkKind } from './link.ts';
import type { InvestmentActivityRow } from './investment-activity.ts';

/** A mortgage with what the interest estimate needs. */
export type TaxMortgageRow = {
  account_id: string;
  name: string;
  interest_rate: number | null;
  balance_current: number | null;
  item_kind: LinkKind;
  /** null when it has no mortgage_details row. */
  source: string | null;
  ytd_interest_paid: number | null;
  escrow_monthly: number | null;
  payment_match: string | null;
  anchor_balance: number | null;
  anchor_date: string | null;
};

/** Investment activity with its account's name. */
export type TaxInvestmentActivity = InvestmentActivityRow & { account_name: string };

/** A transaction line in the year, with its account and tax tag. */
export type TaxLineRow = {
  transaction_id: string;
  split_id: number | null;
  split_note: string | null;
  total_amount: number;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  pending: number;
  plaid_category_primary: string | null;
  plaid_category_detailed: string | null;
  account_name: string;
  account_type: string | null;
  account_subtype: string | null;
  /** The part's own tag, else the transaction's (null = none set). */
  tax_tag: string | null;
};
