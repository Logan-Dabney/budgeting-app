// The mortgage_details table. Statements run inside whatever transaction the caller has open.
import type { IMortgageDetailsStore } from '../interfaces/mortgage-details-store.ts';
import type { MortgageDetailsRow, LenderMortgageDetails } from '../types/mortgage-details.ts';
import { UsesDatabase } from '../database.ts';

export class MortgageDetailsStore extends UsesDatabase implements IMortgageDetailsStore {
  #byAccount = this.db.prepare<[accountId: string], MortgageDetailsRow>(
    'SELECT * FROM mortgage_details WHERE account_id = ?',
  );
  #upsertLender = this.db.prepare<LenderMortgageDetails>(`
      INSERT INTO mortgage_details (account_id, source, rate_type, loan_type,
        escrow_balance, maturity_date, origination_date, origination_principal, ytd_interest_paid,
        ytd_principal_paid, last_payment_amount, last_payment_date, past_due_amount, has_pmi, updated_at)
      VALUES (:account_id, 'plaid', :rate_type, :loan_type, :escrow_balance, :maturity_date, :origination_date,
        :origination_principal, :ytd_interest_paid, :ytd_principal_paid, :last_payment_amount, :last_payment_date,
        :past_due_amount, :has_pmi, datetime('now'))
      ON CONFLICT(account_id) DO UPDATE SET source = 'plaid', rate_type = excluded.rate_type,
        loan_type = excluded.loan_type, escrow_balance = excluded.escrow_balance,
        maturity_date = excluded.maturity_date, origination_date = excluded.origination_date,
        origination_principal = excluded.origination_principal, ytd_interest_paid = excluded.ytd_interest_paid,
        ytd_principal_paid = excluded.ytd_principal_paid, last_payment_amount = excluded.last_payment_amount,
        last_payment_date = excluded.last_payment_date, past_due_amount = excluded.past_due_amount,
        has_pmi = excluded.has_pmi, updated_at = excluded.updated_at`);
  #upsertAnchor = this.db.prepare<{ account_id: string; balance: number | null; date: string }>(`
      INSERT INTO mortgage_details (account_id, source, anchor_balance, anchor_date, updated_at)
      VALUES (:account_id, 'manual', :balance, :date, datetime('now'))
      ON CONFLICT(account_id) DO UPDATE SET anchor_balance = excluded.anchor_balance,
        anchor_date = excluded.anchor_date, updated_at = excluded.updated_at`);
  #insertManual = this.db.prepare<[accountId: string]>(
    "INSERT OR IGNORE INTO mortgage_details (account_id, source) VALUES (?, 'manual')",
  );
  #setEscrow = this.db.prepare<{ account_id: string; escrow_monthly: number | null }>(
    'UPDATE mortgage_details SET escrow_monthly = :escrow_monthly WHERE account_id = :account_id',
  );
  #setPaymentMatch = this.db.prepare<{ account_id: string; payment_match: string | null }>(
    'UPDATE mortgage_details SET payment_match = :payment_match WHERE account_id = :account_id',
  );
  #delete = this.db.prepare<[accountId: string]>('DELETE FROM mortgage_details WHERE account_id = ?');

  getMortgageDetails(accountId: string): MortgageDetailsRow | undefined {
    return this.#byAccount.get(accountId);
  }

  upsertLenderMortgageDetails(details: LenderMortgageDetails): void {
    this.#upsertLender.run({
      account_id: details.account_id,
      rate_type: details.rate_type,
      loan_type: details.loan_type,
      escrow_balance: details.escrow_balance,
      maturity_date: details.maturity_date,
      origination_date: details.origination_date,
      origination_principal: details.origination_principal,
      ytd_interest_paid: details.ytd_interest_paid,
      ytd_principal_paid: details.ytd_principal_paid,
      last_payment_amount: details.last_payment_amount,
      last_payment_date: details.last_payment_date,
      past_due_amount: details.past_due_amount,
      has_pmi: details.has_pmi,
    });
  }

  upsertMortgageAnchor(accountId: string, balance: number | null, date: string): void {
    this.#upsertAnchor.run({ account_id: accountId, balance, date });
  }

  insertManualMortgageDetailsIfMissing(accountId: string): void {
    this.#insertManual.run(accountId);
  }

  setMortgageEscrow(accountId: string, escrowMonthly: number | null): void {
    this.#setEscrow.run({ account_id: accountId, escrow_monthly: escrowMonthly });
  }

  setMortgagePaymentMatch(accountId: string, text: string | null): void {
    this.#setPaymentMatch.run({ account_id: accountId, payment_match: text });
  }

  deleteMortgageDetails(accountId: string): void {
    this.#delete.run(accountId);
  }
}
