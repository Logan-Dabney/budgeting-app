// The mortgage report. Read-only: mortgages with their connection and details,
// payoff plans with their mortgage, and money leaving your own accounts.
import type { DatabaseSync } from 'node:sqlite';
import type { IReadonlyMortgageReport } from '../interfaces/mortgage-report.ts';
import type { MortgageRow, ActiveMortgagePlan, PaymentCandidate } from '../types/mortgage-report.ts';
import { Statement } from '../statement.ts';

export class MortgageReport implements IReadonlyMortgageReport {
  #withDetails: Statement<[], MortgageRow>;
  #activePlans: Statement<[], ActiveMortgagePlan>;
  #paymentCandidates: Statement<[after: string], PaymentCandidate>;

  constructor(db: DatabaseSync) {
    this.#withDetails = new Statement(
      db,
      `
      SELECT a.*, i.kind AS item_kind, i.institution_name, m.source, m.rate_type, m.loan_type, m.escrow_balance,
        m.escrow_monthly, m.payment_match, m.maturity_date, m.origination_date, m.origination_principal,
        m.ytd_interest_paid, m.ytd_principal_paid, m.last_payment_amount, m.last_payment_date,
        m.past_due_amount, m.has_pmi, m.anchor_balance, m.anchor_date, m.updated_at AS details_updated_at
      FROM accounts a JOIN items i USING (item_id) LEFT JOIN mortgage_details m USING (account_id)
      WHERE a.type = 'loan' AND a.subtype = 'mortgage'
      ORDER BY a.name`,
    );
    this.#activePlans = new Statement(
      db,
      `
      SELECT p.*, a.name, a.balance_current FROM mortgage_plans p JOIN accounts a USING (account_id)
      WHERE a.type = 'loan' AND a.subtype = 'mortgage' AND COALESCE(a.balance_current, 0) > 0`,
    );
    this.#paymentCandidates = new Statement(
      db,
      `
      SELECT t.transaction_id, t.date, t.name, t.merchant_name, t.amount, t.plaid_category_detailed, a.name AS account_name
      FROM transactions t JOIN accounts a USING (account_id)
      WHERE t.amount > 0 AND t.pending = 0 AND t.date > ?
        AND COALESCE(a.type, '') NOT IN ('loan')
      ORDER BY t.date, t.transaction_id`,
    );
  }

  getMortgagesWithDetailsByName(): MortgageRow[] {
    return this.#withDetails.all();
  }

  getActiveMortgagePlans(): ActiveMortgagePlan[] {
    return this.#activePlans.all();
  }

  getPaymentCandidatesAfterOldestFirst(after: string): PaymentCandidate[] {
    return this.#paymentCandidates.all(after);
  }
}
