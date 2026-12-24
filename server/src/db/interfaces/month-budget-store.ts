// The month_budgets table: a category's budget for one month, set on the Budget
// tab (domains/budget/budget-service.ts) or raised at month end
// (domains/budget/allocation-service.ts).

export interface IReadonlyMonthBudgetStore {
  /** The month's budget for the category, or undefined when the month has none (the usual one applies). */
  getMonthBudgetAmount(month: string, categoryId: number): number | undefined;
}

export interface IMonthBudgetStore extends IReadonlyMonthBudgetStore {
  /** Sets (or replaces) the month's budget for a category. */
  upsertMonthBudget(month: string, categoryId: number, amount: number): void;
  /** Sets the month's budget for a category only if the month has none yet. */
  insertMonthBudgetIfMissing(month: string, categoryId: number, amount: number): void;
  /** Takes amount back off a month's budget (undoing a month end), never below 0. Never adds a month. */
  lowerMonthBudget(month: string, categoryId: number, amount: number): void;
}
