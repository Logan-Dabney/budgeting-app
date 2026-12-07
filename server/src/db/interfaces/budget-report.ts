// The budget summary (domains/budget/budget-service.ts getMonthSummary): every category's budget and
// what moved through it in one month.
import type { CategoryMonthRow } from '../types/budget-report.ts';

export interface IReadonlyBudgetReport {
  /** Every category, in the order the app shows them. from and to are the month's first and last day. */
  getMonthCategoriesInDisplayOrder(from: string, to: string, month: string): CategoryMonthRow[];
}
