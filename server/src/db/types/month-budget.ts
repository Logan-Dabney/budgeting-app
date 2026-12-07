// Rows of the month_budgets table: a category's budget for one month, over its usual monthly_budget.

/** A month_budgets row. */
export type MonthBudgetRow = {
  /** 'YYYY-MM'. */
  month: string;
  category_id: number;
  amount: number;
};
