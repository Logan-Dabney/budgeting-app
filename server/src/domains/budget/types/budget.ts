// The shapes BudgetService takes and returns (../interfaces/budget-service.ts).
import type { HistoryStart } from '../../../db/types/budget-report.ts';
import type { CategoryKind } from '../../../../../shared/types/categories.ts';
import type { MonthProjection } from '../../../../../shared/types/budget.ts';

/** One category's budget, spending and what's left in the month. */
export type CategorySummary = {
  id: number;
  name: string;
  kind: CategoryKind;
  budget: number;
  /** budget + carried: what the month has to spend. */
  available: number;
  spent: number;
  /** available - spent. */
  remaining: number;
  /** The month it started rolling over ('YYYY-MM'); null when it doesn't (always for income and transfers). */
  rollover_since: string | null;
  /**
   * What it carried in from the month before: unspent budget, or negative for overspending, piling up
   * from rollover_since on. Only for a category that rolls over in this month (0 in its first month).
   */
  carried?: number;
  /** Spending a sinking fund paid for (not counted in spent). Only when there was some. */
  from_funds?: number;
};

/** Where the shortest history starts, and the first month ('YYYY-MM') that is full for it and so for every bank. */
export type ShortestHistory = HistoryStart & { first_full_month: string };

/** Every category's budget and spending in one month, and the month's totals. */
export type MonthSummary = {
  month: string;
  from: string;
  to: string;
  income: number;
  spent: number;
  budgeted: number;
  from_funds: number;
  /** What rollover categories carried in, together. */
  carried: number;
  /**
   * What rollover categories keep for next month out of this month's money: their budgets less their
   * spending (negative when they went over, since next month pays that back). Month end leaves it out
   * of the leftover it divides up when it's more than 0.
   */
  rolled_over: number;
  /** What came in without a category. It counts against spending, not as income, until it gets one. */
  uncategorized_in: number;
  /** income - spent. */
  leftover: number;
  categories: CategorySummary[];
  /** Where the month is heading. Only for today's month from PROJECTION_FIRST_DAY on, when asked for. */
  projected?: MonthProjection;
};
