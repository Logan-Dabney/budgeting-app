// The alerts report. Read-only: transaction lines and charges with their categories.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IReadonlyAlertReport } from '../interfaces/alert-report.ts';
import type { LineCategory, ChargeWithCategory, ExpenseLineWithCategory } from '../types/alert-report.ts';
import { rows } from '../rows.ts';

export class AlertReport implements IReadonlyAlertReport {
  #lineCategories: StatementSync;
  #largeCharges: StatementSync;
  #expenseLines: StatementSync;

  constructor(db: DatabaseSync) {
    this.#lineCategories = db.prepare(
      'SELECT transaction_id, category_id FROM transaction_lines WHERE date BETWEEN :from AND :to',
    );
    this.#largeCharges = db.prepare(`
      SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.amount >= :minAmount AND t.date >= :since AND COALESCE(c.kind, 'expense') != 'transfer'`);
    this.#expenseLines = db.prepare(`
      SELECT t.*, c.name AS category FROM transaction_lines t JOIN categories c ON c.id = t.category_id
      WHERE c.kind = 'expense' AND t.date BETWEEN :from AND :to`);
  }

  getLineCategoriesBetween(from: string, to: string): LineCategory[] {
    return rows<LineCategory>(this.#lineCategories.all({ from, to }));
  }

  getLargeChargesSince(minAmount: number, since: string): ChargeWithCategory[] {
    return rows<ChargeWithCategory>(this.#largeCharges.all({ minAmount, since }));
  }

  getExpenseLinesBetween(from: string, to: string): ExpenseLineWithCategory[] {
    return rows<ExpenseLineWithCategory>(this.#expenseLines.all({ from, to }));
  }
}
