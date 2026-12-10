// The budget report. Read-only: categories with their month budgets and transaction lines.
import type { IReadonlyBudgetReport } from '../interfaces/budget-report.ts';
import type { CategoryMonthRow, RolloverTotalsRow } from '../types/budget-report.ts';
import { BaseReport } from './base-report.ts';

export class BudgetReport extends BaseReport implements IReadonlyBudgetReport {
  #monthCategories = this.db.prepare<{ from: string; to: string; month: string }, CategoryMonthRow>(`
      SELECT c.id, c.name, c.kind, c.sort_order, c.rollover_since,
        COALESCE(mb.amount, c.monthly_budget) AS budget,
        COALESCE((SELECT SUM(t.amount) FROM transaction_lines t
          WHERE t.category_id = c.id AND t.date BETWEEN :from AND :to), 0) AS net
      FROM categories c
      LEFT JOIN month_budgets mb ON mb.category_id = c.id AND mb.month = :month
      ORDER BY c.sort_order, c.name`);

  // Dates are 'YYYY-MM-DD', so "before the 1st of :month" is every earlier day.
  #rolloverTotals = this.db.prepare<{ month: string }, RolloverTotalsRow>(`
      SELECT c.id, c.rollover_since, c.monthly_budget,
        COALESCE((SELECT SUM(mb.amount - c.monthly_budget) FROM month_budgets mb
          WHERE mb.category_id = c.id AND mb.month >= c.rollover_since AND mb.month < :month), 0) AS budget_overrides,
        COALESCE((SELECT SUM(t.amount) FROM transaction_lines t
          WHERE t.category_id = c.id AND t.date >= c.rollover_since || '-01' AND t.date < :month || '-01'), 0) AS net
      FROM categories c
      WHERE c.kind = 'expense' AND c.rollover_since IS NOT NULL AND c.rollover_since < :month`);

  getMonthCategoriesInDisplayOrder(from: string, to: string, month: string): CategoryMonthRow[] {
    return this.#monthCategories.all({ from, to, month });
  }

  getRolloverTotalsBefore(month: string): RolloverTotalsRow[] {
    return this.#rolloverTotals.all({ month });
  }
}
