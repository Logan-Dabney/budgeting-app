// The budget summary (domains/budget/budget-service.ts getMonthSummary): every category's budget and
// what moved through it in one month, and what rollover categories carried in before it.
import type { CategoryMonthRow, RolloverTotalsRow } from '../types/budget-report.ts';

export interface IReadonlyBudgetReport {
  /** Every category, in the order the app shows them. from and to are the month's first and last day. */
  getMonthCategoriesInDisplayOrder(from: string, to: string, month: string): CategoryMonthRow[];
  /**
   * Each spending category that rolled over before `month` ('YYYY-MM'): its month-budget overrides
   * and transaction lines from its rollover_since month up to the end of the month before `month`.
   */
  getRolloverTotalsBefore(month: string): RolloverTotalsRow[];
  /** The date of the first transaction of each linked bank and of each account you added yourself, in no set order. */
  getHistoryStarts(): string[];
}
