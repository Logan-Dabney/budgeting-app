// The month's budget summary, and setting a category's budget for one month. BudgetService
// (../budget-service.ts) fills these.
import type { CategoryKind } from '../../../../../shared/types/categories.ts';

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
};

export interface IReadonlyBudgetService {
  /** The month ('YYYY-MM'); 400 for one that isn't. */
  getMonthSummary(month: string): MonthSummary;
}

export interface IBudgetService extends IReadonlyBudgetService {
  /** Sets the category's budget for that month only; returns the month's summary. */
  setMonthBudget(month: string, categoryId: unknown, amount: number): MonthSummary;
}
