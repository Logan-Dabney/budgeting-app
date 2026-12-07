// Spending trends (domains/insights/trend-service.ts): spending per expense category over a range of days.
import type { CategorySpending } from '../types/trend-report.ts';

export interface IReadonlyTrendReport {
  /** Spending per expense category between two days (inclusive); categories with none are left out. */
  getSpendingByCategory(from: string, to: string): CategorySpending[];
}
