// The trends report. Read-only: spending lines grouped by category.
import type { IReadonlyTrendReport } from '../interfaces/trend-report.ts';
import type { CategorySpending } from '../types/trend-report.ts';
import { UsesDatabase } from '../database.ts';

export class TrendReport extends UsesDatabase implements IReadonlyTrendReport {
  #byCategory = this.db.prepare<{ from: string; to: string }, CategorySpending>(`
      SELECT c.id, c.name, COALESCE(SUM(t.amount), 0) AS amount
      FROM transaction_lines t JOIN categories c ON c.id = t.category_id
      WHERE c.kind = 'expense' AND t.date BETWEEN :from AND :to
      GROUP BY c.id`);

  getSpendingByCategory(from: string, to: string): CategorySpending[] {
    return this.#byCategory.all({ from, to });
  }
}
