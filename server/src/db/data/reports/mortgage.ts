// Mortgages with their connection and details (domains/accounts/mortgage.ts),
// payoff plans on mortgages still owed (month end, domains/budget/budget.ts),
// and spotting mortgage payments: money leaving your own accounts. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { AccountRow } from '../../types/account.ts';
import type { LinkKind } from '../../types/link.ts';
import type { MortgageDetailsRow } from '../../types/mortgage-details.ts';
import type { MortgagePlanRow } from '../../types/mortgage-plan.ts';
import { rows } from '../../rows.ts';

/** A mortgage account with its connection and details. */
export type MortgageRow = AccountRow &
  Omit<MortgageDetailsRow, 'account_id' | 'updated_at'> & {
    item_kind: LinkKind;
    institution_name: string | null;
    details_updated_at: string | null;
  };

/** A payoff plan with its mortgage's name and balance. */
export type ActiveMortgagePlan = MortgagePlanRow & { name: string; balance_current: number | null };

export interface PaymentCandidate {
  transaction_id: string;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  plaid_category_detailed: string | null;
  account_name: string;
}

export interface MortgageReads {
  /** Every mortgage with its connection and details, by name. */
  getMortgagesWithDetailsByName(): MortgageRow[];
  /** Plans on mortgages with a balance left. */
  getActiveMortgagePlans(): ActiveMortgagePlan[];
  /** Posted money out of accounts other than loans after that day, oldest first. */
  paymentCandidates(after: string): PaymentCandidate[];
}

export function mortgageReads(db: DatabaseSync) {
  const withDetails = db.prepare(`
    SELECT a.*, i.kind AS item_kind, i.institution_name, m.source, m.rate_type, m.loan_type, m.escrow_balance,
      m.escrow_monthly, m.payment_match, m.maturity_date, m.origination_date, m.origination_principal,
      m.ytd_interest_paid, m.ytd_principal_paid, m.last_payment_amount, m.last_payment_date,
      m.past_due_amount, m.has_pmi, m.anchor_balance, m.anchor_date, m.updated_at AS details_updated_at
    FROM accounts a JOIN items i USING (item_id) LEFT JOIN mortgage_details m USING (account_id)
    WHERE a.type = 'loan' AND a.subtype = 'mortgage'
    ORDER BY a.name`);
  const activePlans = db.prepare(`
    SELECT p.*, a.name, a.balance_current FROM mortgage_plans p JOIN accounts a USING (account_id)
    WHERE a.type = 'loan' AND a.subtype = 'mortgage' AND COALESCE(a.balance_current, 0) > 0`);
  const paymentCandidates = db.prepare(
    `
    SELECT t.transaction_id, t.date, t.name, t.merchant_name, t.amount, t.plaid_category_detailed, a.name AS account_name
    FROM transactions t JOIN accounts a USING (account_id)
    WHERE t.amount > 0 AND t.pending = 0 AND t.date > ?
      AND COALESCE(a.type, '') NOT IN ('loan')
    ORDER BY t.date, t.transaction_id`,
  );

  return {
    getMortgagesWithDetailsByName: () => rows<MortgageRow>(withDetails.all()),
    getActiveMortgagePlans: () => rows<ActiveMortgagePlan>(activePlans.all()),
    paymentCandidates: (after) => rows<PaymentCandidate>(paymentCandidates.all(after)),
  } satisfies MortgageReads;
}
