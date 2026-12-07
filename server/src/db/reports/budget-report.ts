// The budget report. Read-only: categories with their month budgets and transaction lines.
import type { IReadonlyBudgetReport } from '../interfaces/budget-report.ts';
import type { CategoryMonthRow } from '../types/budget-report.ts';
import { UsesDatabase } from '../database.ts';

export class BudgetReport extends UsesDatabase implements IReadonlyBudgetReport {
  #monthCategories = this.db.prepare<{ from: string; to: string; month: string }, CategoryMonthRow>(`
      SELECT c.id, c.name, c.kind, c.sort_order,
        COALESCE(mb.amount, c.monthly_budget) AS budget,
        COALESCE((SELECT SUM(t.amount) FROM transaction_lines t
          WHERE t.category_id = c.id AND t.date BETWEEN :from AND :to), 0) AS net
      FROM categories c
      LEFT JOIN month_budgets mb ON mb.category_id = c.id AND mb.month = :month
      ORDER BY c.sort_order, c.name`);

  getMonthCategoriesInDisplayOrder(from: string, to: string, month: string): CategoryMonthRow[] {
    return this.#monthCategories.all({ from, to, month });
  }
}
