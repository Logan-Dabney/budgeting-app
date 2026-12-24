// The year in review, as GET /api/year-review/:year sends it. Shared by the server and the web app.
// Types only, no values: import them with `import type`, so neither app needs this folder when it runs.

/** One finished month of the year. Spending counts what sinking funds paid, which the month's own report leaves out. */
export type YearMonth = {
  month: string;
  income: number;
  spent: number;
  leftover: number;
  /** The part of spent that sinking funds paid. */
  from_funds: number;
  /** What came in without a category: in neither income nor spent. */
  uncategorized_in: number;
};

/** One spending category over the months shown. */
export type YearCategory = {
  id: number;
  name: string;
  spent: number;
  monthly_average: number;
  /** The same months a year earlier; null when the two years can't be compared month for month. */
  previous_spent: number | null;
};

/** A category that moved a lot from the year before, in words. */
export type YearChange = { category_id: number; direction: 'up' | 'down'; text: string };

/** This year against the same months of the year before, counting only months every bank covers. */
export type YearComparison = {
  year: number;
  /** The first and last month compared, in this year ('YYYY-MM'). */
  from_month: string;
  to_month: string;
  /** True when they are all the months shown. */
  is_whole: boolean;
  spent: number;
  previous_spent: number;
  changes: YearChange[];
};

/** How net worth moved in the year, from the daily snapshots. */
export type YearNetWorth = {
  start: { date: string; net_worth: number };
  end: { date: string; net_worth: number };
  change: number;
  cash_change: number;
  investments_change: number;
  other_change: number;
  /** Positive when you owe less. */
  debt_paid_down: number;
  /** Accounts added after `start`, whose balances are part of the change. date is null when it isn't known. */
  accounts_added: { name: string; date: string | null }[];
  /** Accounts only one person sees since a day in between, whose balances left net worth then. */
  went_private: { person: string; date: string }[];
};

export type YearReview = {
  year: number;
  /** The year isn't over: it counts its finished months only, and net worth up to today. */
  is_current: boolean;
  has_data: boolean;
  /** The year in a sentence or two; the notification says the same. */
  headline: string;
  months: YearMonth[];
  totals: {
    income: number;
    spent: number;
    leftover: number;
    /**
     * leftover as a percent of income, over the months every bank covers; null without any, or when too much came
     * in without a category to say.
     */
    leftover_pct: number | null;
    /** The first month leftover_pct covers. */
    leftover_pct_from: string | null;
    bills: number;
    everyday: number;
    /** The part of spent that sinking funds paid. */
    from_funds: number;
    /** What came in without a category: in neither income nor spent. */
    uncategorized_in: number;
  };
  /** Where to sort what came in without a category: the month with the most of it. Null when nothing did. */
  uncategorized: { category_id: number; month: string } | null;
  categories: YearCategory[];
  comparison: YearComparison | null;
  /**
   * The bank (or account you added) whose history starts last, when that keeps some of the months shown out of the
   * comparison, or out of the year altogether.
   */
  short_history: { name: string; first_date: string } | null;
  /** Not counting bills or what was refunded in full. */
  biggest: { name: string; amount: number; date: string; category: string }[];
  /** Not counting bills. */
  top_places: { name: string; amount: number; count: number }[];
  net_worth: YearNetWorth | null;
};
