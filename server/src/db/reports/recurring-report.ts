// The recurring report. Read-only: whole transactions with their category. Hidden ones are
// left out, and money that pays you back: Sam paying their half each month isn't a paycheck. When less
// than half of it pays you back (a paycheck with a dinner repaid in it), the rest is what counts.
import type { IReadonlyRecurringReport } from '../interfaces/recurring-report.ts';
import type { RecurringCandidate } from '../types/recurring-report.ts';
import { COUNTED_WHOLE, IS_PAYBACK, PAYS_BACK } from '../owed-sql.ts';
import { BaseReport } from './base-report.ts';

export class RecurringReport extends BaseReport implements IReadonlyRecurringReport {
  #since = this.db.prepare<[date: string], RecurringCandidate>(`
      SELECT t.transaction_id, t.account_id, t.date, t.name, t.merchant_name, ${COUNTED_WHOLE} AS amount, t.pending,
        c.name AS category, c.kind AS category_kind
      FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.date >= ? AND t.hidden = 0 AND (NOT ${IS_PAYBACK} OR ${COUNTED_WHOLE} < -${PAYS_BACK})`);

  getTransactionsSince(date: string): RecurringCandidate[] {
    return this.#since.all(date);
  }
}
