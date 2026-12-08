// The shapes BudgetService takes and returns (../interfaces/budget-service.ts).
import type { CategoryKind } from '../../../../../shared/types/categories.ts';
import type { MonthProjection } from '../../../../../shared/types/budget.ts';

/** One category's budget, spending and what's left in the month. */
export type CategorySummary = {
  id: number;
  name: string;
  kind: CategoryKind;
  budget: number;
  spent: number;
  remaining: number;
  /** Spending a sinking fund paid for (not counted in spent). Only when there was some. */
  from_funds?: number;
};

/** Every category's budget and spending in one month, and the month's totals. */
export type MonthSummary = {
  month: string;
  from: string;
  to: string;
  income: number;
  spent: number;
  budgeted: number;
  from_funds: number;
  leftover: number;
  categories: CategorySummary[];
  /** Where the month is heading. Only for today's month from PROJECTION_FIRST_DAY on, when asked for. */
  projected?: MonthProjection;
};
