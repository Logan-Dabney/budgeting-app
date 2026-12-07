// The monthly report's reads. Read-only: spending lines with their category.
import type { DatabaseSync } from 'node:sqlite';
import type { IReadonlyMonthlyReport } from '../interfaces/monthly-report.ts';
import type { ReportExpenseLine } from '../types/monthly-report.ts';
import { Statement } from '../statement.ts';

export class MonthlyReport implements IReadonlyMonthlyReport {
  #expenseLines: Statement<{ from: string; to: string }, ReportExpenseLine>;

  constructor(db: DatabaseSync) {
    this.#expenseLines = new Statement(
      db,
      `
      SELECT t.transaction_id, t.split_id, t.date, t.name, t.merchant_name, t.amount, c.name AS category
      FROM transaction_lines t JOIN categories c ON c.id = t.category_id
      WHERE c.kind = 'expense' AND t.date BETWEEN :from AND :to`,
    );
  }

  getExpenseLinesBetween(from: string, to: string): ReportExpenseLine[] {
    return this.#expenseLines.all({ from, to });
  }
}
