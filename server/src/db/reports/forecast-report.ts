// The forecast report. Read-only: recent spending lines.
import type { DatabaseSync } from 'node:sqlite';
import type { IReadonlyForecastReport } from '../interfaces/forecast-report.ts';
import type { ExpenseLineAmount } from '../types/forecast-report.ts';
import { Statement } from '../statement.ts';

export class ForecastReport implements IReadonlyForecastReport {
  #expenseLinesAfter: Statement<{ after: string; to: string }, ExpenseLineAmount>;

  constructor(db: DatabaseSync) {
    this.#expenseLinesAfter = new Statement(
      db,
      `
      SELECT t.transaction_id, t.amount FROM transaction_lines t JOIN categories c ON c.id = t.category_id
      WHERE c.kind = 'expense' AND t.date > :after AND t.date <= :to`,
    );
  }

  getExpenseLinesAfter(after: string, to: string): ExpenseLineAmount[] {
    return this.#expenseLinesAfter.all({ after, to });
  }
}
