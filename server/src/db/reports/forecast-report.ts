// The forecast report. Read-only: recent spending lines. An account that is private by now is left out with its past:
// this is about what is coming.
import type { IReadonlyForecastReport } from '../interfaces/forecast-report.ts';
import type { ExpenseLineAmount } from '../types/forecast-report.ts';
import { BaseReport } from './base-report.ts';

export class ForecastReport extends BaseReport implements IReadonlyForecastReport {
  #expenseLinesAfter = this.db.prepare<{ after: string; to: string }, ExpenseLineAmount>(`
      SELECT t.transaction_id, t.account_id, t.amount FROM transaction_lines t JOIN shared_accounts USING (account_id) JOIN categories c ON c.id = t.category_id
      WHERE c.kind = 'expense' AND t.date > :after AND t.date <= :to AND t.fund_id IS NULL
        AND NOT (c.name = 'Uncategorized' AND t.amount < 0)`);

  #pendingCharges = this.db.prepare<[accountId: string], { amount: number }>(`
      SELECT COALESCE(SUM(amount), 0) AS amount FROM shared_transactions
      WHERE account_id = ? AND pending = 1 AND amount > 0 AND hidden = 0`);

  getExpenseLinesAfter(after: string, to: string): ExpenseLineAmount[] {
    return this.#expenseLinesAfter.all({ after, to });
  }

  getPendingChargesTotal(accountId: string): number {
    return this.#pendingCharges.get(accountId)?.amount ?? 0;
  }
}
