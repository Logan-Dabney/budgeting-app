// The recurring report. Read-only: whole transactions with their category. Hidden ones are
// left out, and money that pays you back: Sam paying their half each month isn't a paycheck. When less
// than half of it pays you back (a paycheck with a dinner repaid in it), the rest is what counts.
import type { IReadonlyRecurringReport } from '../interfaces/recurring-report.ts';
import type { RecurringCandidate } from '../types/recurring-report.ts';
import { CARD_PAYMENT_CODE } from '../../config/constants.ts';
import { COUNTED_WHOLE, IS_PAYBACK, PAYS_BACK } from '../owed-sql.ts';
import { BaseReport } from './base-report.ts';

export class RecurringReport extends BaseReport implements IReadonlyRecurringReport {
  #since = this.db.prepare<{ date: string; withPrivate: number }, RecurringCandidate>(`
      SELECT t.transaction_id, t.account_id, t.date, t.name, t.merchant_name, ${COUNTED_WHOLE} AS amount, t.pending,
        CASE WHEN EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)
          THEN NULL ELSE t.fund_id END AS fund_id,
        c.name AS category, c.kind AS category_kind, a.type AS account_type,
        t.plaid_category_detailed = '${CARD_PAYMENT_CODE}' AS is_card_payment,
        b.balance_available IS NOT NULL AS pending_in_balance
      FROM shared_transactions t JOIN account_labels a ON a.account_id = t.account_id
      LEFT JOIN shared_accounts b ON b.account_id = t.account_id LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.date >= :date AND (:withPrivate = 1 OR b.account_id IS NOT NULL) AND t.hidden = 0 AND (NOT ${IS_PAYBACK} OR ${COUNTED_WHOLE} < -${PAYS_BACK})`);

  getTransactionsSince(date: string): RecurringCandidate[] {
    return this.#since.all({ date, withPrivate: 0 });
  }

  getPastTransactionsSince(date: string): RecurringCandidate[] {
    return this.#since.all({ date, withPrivate: 1 });
  }
}
