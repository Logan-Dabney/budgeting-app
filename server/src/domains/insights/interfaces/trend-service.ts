// Spending trends: month over month by category, with plain-language callouts. TrendService
// (../trend-service.ts) fills these.
import type { SpendingTrends } from '../types/trend.ts';

export interface IReadonlyTrendService {
  /** The `months` months up to and including today's (6 when left out). */
  getSpendingTrends(today: string, options?: { months?: number }): SpendingTrends;
}
