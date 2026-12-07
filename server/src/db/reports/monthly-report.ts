// The monthly report's reads. Read-only: spending lines with their category.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IReadonlyMonthlyReport } from '../interfaces/monthly-report.ts';
import type { ReportExpenseLine } from '../types/monthly-report.ts';
import { rows } from '../rows.ts';

export class MonthlyReport implements IReadonlyMonthlyReport {
  #expenseLines: StatementSync;

  constructor(db: DatabaseSync) {
    this.#expenseLines = db.prepare(`
      SELECT t.transaction_id, t.split_id, t.date, t.name, t.merchant_name, t.amount, c.name AS category
      FROM transaction_lines t JOIN categories c ON c.id = t.category_id
      WHERE c.kind = 'expense' AND t.date BETWEEN :from AND :to`);
  }

  getExpenseLinesBetween(from: string, to: string): ReportExpenseLine[] {
    return rows<ReportExpenseLine>(this.#expenseLines.all({ from, to }));
  }
}
