// The budget summary (domains/budget/budget-service.ts getMonthSummary): every category's budget and
// what moved through it in one month, and what rollover categories carried in before it.
import type { CategoryMonthRow, HistoryStart, RolloverTotalsRow } from '../types/budget-report.ts';

export interface IReadonlyBudgetReport {
  /** Every category, in the order the app shows them. from and to are the month's first and last day. */
  getMonthCategoriesInDisplayOrder(from: string, to: string, month: string): CategoryMonthRow[];
  /** What came in (more than 0) without a category between two days, both included. */
  getUncategorizedMoneyIn(from: string, to: string): number;
  /**
   * Each spending category that rolled over before `month` ('YYYY-MM'): its month-budget overrides
   * and transaction lines from its rollover_since month up to the end of the month before `month`.
   */
  getRolloverTotalsBefore(month: string): RolloverTotalsRow[];
  /**
   * Where the history of each linked bank and of each account you added yourself starts, in no set order: its
   * first transaction, or for a bank the day it was linked if that is earlier. None for one without transactions.
   */
  getHistoryStarts(): HistoryStart[];
}
