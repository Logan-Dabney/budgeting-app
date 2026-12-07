// The debt report. Read-only: cards and loans with their connection and mortgage details.
import type { DatabaseSync } from 'node:sqlite';
import type { IReadonlyDebtReport } from '../interfaces/debt-report.ts';
import type { DebtRow } from '../types/debt-report.ts';
import { Statement } from '../statement.ts';

export class DebtReport implements IReadonlyDebtReport {
  #debts: Statement<[], DebtRow>;

  constructor(db: DatabaseSync) {
    this.#debts = new Statement(
      db,
      `
      SELECT a.account_id, a.name, a.type, a.subtype, a.balance_current, a.interest_rate, a.min_payment,
        a.next_payment_due, a.terms_source, a.item_id, i.institution_name, i.kind AS item_kind,
        m.maturity_date, m.escrow_monthly
      FROM accounts a JOIN items i USING (item_id) LEFT JOIN mortgage_details m USING (account_id)
      WHERE a.type IN ('credit', 'loan') AND COALESCE(a.balance_current, 0) > 0
      ORDER BY a.name`,
    );
  }

  getDebtsByName(): DebtRow[] {
    return this.#debts.all();
  }
}
