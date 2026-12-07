// The month's budget summary, and setting a category's budget for one month. BudgetService
// (../budget-service.ts) fills these.
import type { MonthSummary } from '../types/budget.ts';

export interface IReadonlyBudgetService {
  /** The month ('YYYY-MM'); 400 for one that isn't. */
  getMonthSummary(month: string): MonthSummary;
}

export interface IBudgetService extends IReadonlyBudgetService {
  /** Sets the category's budget for that month only; returns the month's summary. */
  setMonthBudget(month: string, categoryId: unknown, amount: number): MonthSummary;
}
