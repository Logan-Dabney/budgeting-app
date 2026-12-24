// The mortgage report. Read-only: mortgages with their connection and details,
// payoff plans with their mortgage, and money leaving your own accounts. Hidden
// transactions are kept: a manual mortgage's balance, like a bank's, ignores hide.
import type { IReadonlyMortgageReport } from '../interfaces/mortgage-report.ts';
import type { MortgageRow, ActiveMortgagePlan, PaymentCandidate } from '../types/mortgage-report.ts';
import { SEES_ACCOUNT, SEES_TRANSACTION } from '../privacy-sql.ts';
import { BaseReport } from './base-report.ts';

export class MortgageReport extends BaseReport implements IReadonlyMortgageReport {
  #withDetails = this.db.prepare<{ viewerId: number | null }, MortgageRow>(`
      SELECT a.*, i.kind AS item_kind, COALESCE(a.institution_name, i.institution_name) AS institution_name, m.source, m.rate_type, m.loan_type, m.escrow_balance,
        m.escrow_monthly, m.payment_match, m.maturity_date, m.origination_date, m.origination_principal,
        m.ytd_interest_paid, m.ytd_principal_paid, m.last_payment_amount, m.last_payment_date,
        m.past_due_amount, m.has_pmi, m.anchor_balance, m.anchor_date, m.updated_at AS details_updated_at
      FROM accounts a JOIN items i USING (item_id) LEFT JOIN mortgage_details m USING (account_id)
      WHERE a.type = 'loan' AND a.subtype = 'mortgage' AND ${SEES_ACCOUNT}
      ORDER BY a.name`);
  #privateOwners = this.db.prepare<[], { person_id: number }>(`
      SELECT DISTINCT added_by AS person_id FROM accounts
      WHERE type = 'loan' AND subtype = 'mortgage' AND private_from IS NOT NULL ORDER BY added_by`);
  #activePlans = this.db.prepare<[], ActiveMortgagePlan>(`
      SELECT p.*, a.name, a.balance_current FROM mortgage_plans p JOIN shared_accounts a USING (account_id)
      WHERE a.type = 'loan' AND a.subtype = 'mortgage' AND COALESCE(a.balance_current, 0) > 0`);
  #paymentCandidates = this.db.prepare<{ after: string; viewerId: number | null }, PaymentCandidate>(`
      SELECT t.transaction_id, t.date, t.name, t.merchant_name, t.amount, t.plaid_category_detailed, l.name AS account_name
      FROM transactions t JOIN accounts a USING (account_id) JOIN account_labels l USING (account_id)
      WHERE t.amount > 0 AND t.pending = 0 AND t.date > :after AND ${SEES_TRANSACTION}
        AND COALESCE(a.type, '') NOT IN ('loan')
      ORDER BY t.date, t.transaction_id`);

  getMortgagesWithDetailsByName(viewerId: number | null): MortgageRow[] {
    return this.#withDetails.all({ viewerId });
  }

  getOwnersOfPrivateMortgages(): number[] {
    return this.#privateOwners.all().map((row) => row.person_id);
  }

  getActiveMortgagePlans(): ActiveMortgagePlan[] {
    return this.#activePlans.all();
  }

  getPaymentCandidatesAfterOldestFirst(after: string, viewerId: number | null): PaymentCandidate[] {
    return this.#paymentCandidates.all({ after, viewerId });
  }
}
