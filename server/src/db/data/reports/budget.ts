// The budget summary (domains/budget/budget.ts monthSummary): every category's budget and
// what moved through it in one month. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { CategoryKind } from '../../../../../shared/types/categories.ts';
import { rows } from '../../rows.ts';

/** One category in one month. */
export interface CategoryMonthRow {
  id: number;
  name: string;
  kind: CategoryKind;
  sort_order: number;
  /** The month's own budget if one was set, else the category's usual one. */
  budget: number;
  /** Sum of the month's transaction lines in it (positive = money out). */
  net: number;
}

export interface BudgetReads {
  /** Every category, in the order the app shows them. from and to are the month's first and last day. */
  monthCategories(from: string, to: string, month: string): CategoryMonthRow[];
}

export function budgetReads(db: DatabaseSync) {
  const monthCategories = db.prepare(
    `
    SELECT c.id, c.name, c.kind, c.sort_order,
      COALESCE(mb.amount, c.monthly_budget) AS budget,
      COALESCE((SELECT SUM(t.amount) FROM transaction_lines t
        WHERE t.category_id = c.id AND t.date BETWEEN ? AND ?), 0) AS net
    FROM categories c
    LEFT JOIN month_budgets mb ON mb.category_id = c.id AND mb.month = ?
    ORDER BY c.sort_order, c.name`,
  );

  return {
    monthCategories: (from, to, month) => rows<CategoryMonthRow>(monthCategories.all(from, to, month)),
  } satisfies BudgetReads;
}
