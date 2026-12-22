// Budget screen helpers, as GET /api/summary and GET /api/budgets/suggested send them. Shared by the server and
// the web app. Types only, no values: import them with `import type`, so neither app needs this folder when it runs.

// Where the current month is heading (GET /api/summary's `projected`): money in so far plus paychecks still
// expected, minus spending so far, bills still due and usual everyday spending for the days left. Sinking-fund
// set-asides are left out; month end divides up what's left.
export type MonthProjection = {
  /** The month's last day, which `leftover` is for. */
  date: string;
  /** What should be left over that day, rounded to $10. Negative when the month is heading over. */
  leftover: number;
  income_so_far: number;
  spent_so_far: number;
  /** Paychecks still expected this month. */
  income_expected: number;
  /** Bills still due this month. */
  bills_due: number;
  /** Usual everyday spending (what isn't a bill) for the days left. */
  everyday_spending: number;
  days_left: number;
};

// One expense category's suggested monthly budget (GET /api/budgets/suggested): its average spending over the
// last full months, rounded up to $5. Only categories with spending in those months are listed.
export type SuggestedBudget = {
  category_id: number;
  name: string;
  /** Its budget now (this month's, which is the every-month one unless this month was changed alone). */
  budget: number;
  average: number;
  suggested: number;
};

// GET /api/budgets/suggested.
export type SuggestedBudgets = {
  /** How many full months the averages cover (fewer than asked when there's less history). */
  months: number;
  categories: SuggestedBudget[];
  /** A bank linked just now is still sending its past transactions: no averages until they are in. */
  loading: boolean;
};

// One line of PUT /api/budgets/:month: the category's budget for every month from now on.
export type BudgetAmount = { category_id: number; amount: number };
