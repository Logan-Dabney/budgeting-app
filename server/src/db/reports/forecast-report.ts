// The forecast report. Read-only: recent spending lines.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IReadonlyForecastReport } from '../interfaces/forecast-report.ts';
import type { ExpenseLineAmount } from '../types/forecast-report.ts';
import { rows } from '../rows.ts';

export class ForecastReport implements IReadonlyForecastReport {
  #expenseLinesAfter: StatementSync;

  constructor(db: DatabaseSync) {
    this.#expenseLinesAfter = db.prepare(`
      SELECT t.transaction_id, t.amount FROM transaction_lines t JOIN categories c ON c.id = t.category_id
      WHERE c.kind = 'expense' AND t.date > :after AND t.date <= :to`);
  }

  getExpenseLinesAfter(after: string, to: string): ExpenseLineAmount[] {
    return rows<ExpenseLineAmount>(this.#expenseLinesAfter.all({ after, to }));
  }
}
