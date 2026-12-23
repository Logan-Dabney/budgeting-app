// The cash forecast (domains/planning/forecast-service.ts): recent spending. The cash
// accounts it follows come from the account store.
import type { ExpenseLineAmount } from '../types/forecast-report.ts';

export interface IReadonlyForecastReport {
  /**
   * Spending lines after one day, up to and including another. Money that came in without a category
   * is left out: it may be pay, and would hide what was spent. So is what a sinking fund paid for: that
   * money was already set aside.
   */
  getExpenseLinesAfter(after: string, to: string): ExpenseLineAmount[];
  /** What an account's pending charges add up to (money out only). */
  getPendingChargesTotal(accountId: string): number;
}
