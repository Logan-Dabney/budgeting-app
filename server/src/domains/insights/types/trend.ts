// The shapes TrendService takes and returns (../interfaces/trend-service.ts).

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

/** from_funds: the part of last month's total, or this month's so far, that sinking funds paid. Budget leaves it out. */
export type SpendingTrends = {
  today: string;
  months: string[];
  totals: number[];
  last_month: string;
  last_month_from_funds: number;
  prev_month: string;
  so_far: { through: string; compare_through: string; total: number; last_total: number; from_funds: number };
  categories: CategoryTrend[];
  callouts: TrendCallout[];
};
