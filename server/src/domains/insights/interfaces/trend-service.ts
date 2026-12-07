// Spending trends: month over month by category, with plain-language callouts. TrendService
// (../trend-service.ts) fills these.

/** One expense category's spending over the months shown. */
export type CategoryTrend = {
  id: number;
  name: string;
  series: number[];
  last_month: number;
  prev_month: number;
  usual: number;
  change_pct: number | null;
  so_far: number;
  last_so_far: number;
};

/** A change worth pointing out, in a sentence. */
export type TrendCallout = {
  period: 'last_month' | 'so_far';
  category_id: number;
  name: string;
  direction: string;
  pct: number | null;
  diff: number;
  text: string;
};

export type SpendingTrends = {
  today: string;
  months: string[];
  totals: number[];
  last_month: string;
  prev_month: string;
  so_far: { through: string; compare_through: string; total: number; last_total: number };
  categories: CategoryTrend[];
  callouts: TrendCallout[];
};

export interface IReadonlyTrendService {
  /** The `months` months up to and including today's (6 when left out). */
  getSpendingTrends(today: string, options?: { months?: number }): SpendingTrends;
}
