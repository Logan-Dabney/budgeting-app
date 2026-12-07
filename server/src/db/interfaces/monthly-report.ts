// The monthly report (domains/insights/report.ts): the month's spending lines.
// Net worth comes from the net worth snapshot store, and money in and out of
// investment accounts from the investment activity store.
import type { ReportExpenseLine } from '../types/monthly-report.ts';

export interface IReadonlyMonthlyReport {
  /** Spending lines between two days (inclusive), with their category's name. */
  getExpenseLinesBetween(from: string, to: string): ReportExpenseLine[];
}
