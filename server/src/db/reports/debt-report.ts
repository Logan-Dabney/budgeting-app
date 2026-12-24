// The debt report. Read-only: cards and loans with their connection and mortgage details.
import type { IReadonlyDebtReport } from '../interfaces/debt-report.ts';
import type { DebtRow } from '../types/debt-report.ts';
import { BaseReport } from './base-report.ts';

export class DebtReport extends BaseReport implements IReadonlyDebtReport {
  #debts = this.db.prepare<[], DebtRow>(`
      SELECT a.account_id, a.name, a.type, a.subtype, a.balance_current, a.interest_rate, a.min_payment,
        a.next_payment_due, a.terms_source, a.item_id, COALESCE(a.institution_name, i.institution_name) AS institution_name, i.kind AS item_kind,
        m.maturity_date, m.escrow_monthly
      FROM shared_accounts a JOIN items i USING (item_id) LEFT JOIN mortgage_details m USING (account_id)
      WHERE a.type IN ('credit', 'loan') AND COALESCE(a.balance_current, 0) > 0
      ORDER BY a.name`);

  getDebtsByName(): DebtRow[] {
    return this.#debts.all();
  }
}
