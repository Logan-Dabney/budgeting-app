// The alerts report. Read-only: transaction lines and charges with their categories.
import type { IReadonlyAlertReport } from '../interfaces/alert-report.ts';
import type { LineCategory, ChargeWithCategory, ExpenseLineWithCategory } from '../types/alert-report.ts';
import { UsesDatabase } from '../database.ts';

export class AlertReport extends UsesDatabase implements IReadonlyAlertReport {
  #lineCategories = this.db.prepare<{ from: string; to: string }, LineCategory>(
    'SELECT transaction_id, category_id FROM transaction_lines WHERE date BETWEEN :from AND :to',
  );
  #largeCharges = this.db.prepare<{ minAmount: number; since: string }, ChargeWithCategory>(`
      SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.amount >= :minAmount AND t.date >= :since AND COALESCE(c.kind, 'expense') != 'transfer'`);
  #expenseLines = this.db.prepare<{ from: string; to: string }, ExpenseLineWithCategory>(`
      SELECT t.*, c.name AS category FROM transaction_lines t JOIN categories c ON c.id = t.category_id
      WHERE c.kind = 'expense' AND t.date BETWEEN :from AND :to`);

  getLineCategoriesBetween(from: string, to: string): LineCategory[] {
    return this.#lineCategories.all({ from, to });
  }

  getLargeChargesSince(minAmount: number, since: string): ChargeWithCategory[] {
    return this.#largeCharges.all({ minAmount, since });
  }

  getExpenseLinesBetween(from: string, to: string): ExpenseLineWithCategory[] {
    return this.#expenseLines.all({ from, to });
  }
}
