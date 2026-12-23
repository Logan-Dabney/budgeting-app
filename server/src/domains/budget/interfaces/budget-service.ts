// The month's budget summary, and setting a category's budget for one month. BudgetService
// (../budget-service.ts) fills these.
import type { MonthSummary, ShortestHistory } from '../types/budget.ts';
import type { SuggestedBudgets } from '../../../../../shared/types/budget.ts';

export interface IReadonlyBudgetService {
  /** The month ('YYYY-MM'); 400 for one that isn't. With `today`, today's month also gets `projected`. */
  getMonthSummary(month: string, options?: { today?: string }): MonthSummary;
  /** Each expense category's average spending over the `months` full months before today's, rounded up to $5. */
  getSuggestedBudgets(today: string, months: number): SuggestedBudgets;
  /** The bank (or account you added yourself) whose history starts last; null with no transactions. */
  getShortestHistory(): ShortestHistory | null;
}

export interface IBudgetService extends IReadonlyBudgetService {
  /** Sets the category's budget for that month only; returns the month's summary. */
  setMonthBudget(month: string, categoryId: unknown, amount: number): MonthSummary;
  /**
   * Sets each category's budget from `month` on; earlier months keep theirs. `month` ('YYYY-MM') must be
   * the month of `options.today` ('YYYY-MM-DD'). 400 or 404 changes none.
   */
  setEveryMonthBudgets(month: string, budgets: unknown, options: { today: string }): MonthSummary;
}
