// Rows of the mortgage_details table: what a lender tells us about a mortgage,
// or the starting point and options for a mortgage you added.

/** A mortgage_details row. source 'plaid' = from the lender; 'manual' = a mortgage you added. */
export type MortgageDetailsRow = {
  account_id: string;
  source: string;
  rate_type: string | null;
  loan_type: string | null;
  escrow_balance: number | null;
  escrow_monthly: number | null;
  payment_match: string | null;
  maturity_date: string | null;
  origination_date: string | null;
  origination_principal: number | null;
  ytd_interest_paid: number | null;
  ytd_principal_paid: number | null;
  last_payment_amount: number | null;
  last_payment_date: string | null;
  past_due_amount: number | null;
  has_pmi: number | null;
  anchor_balance: number | null;
  anchor_date: string | null;
  updated_at: string;
};

/** A lender's mortgage facts from Plaid Liabilities (domains/accounts/mortgage-service.ts applyLiabilities). */
export type LenderMortgageDetails = {
  account_id: string;
  rate_type: string | null;
  loan_type: string | null;
  escrow_balance: number | null;
  maturity_date: string | null;
  origination_date: string | null;
  origination_principal: number | null;
  ytd_interest_paid: number | null;
  ytd_principal_paid: number | null;
  last_payment_amount: number | null;
  last_payment_date: string | null;
  past_due_amount: number | null;
  has_pmi: 0 | 1 | null;
};
