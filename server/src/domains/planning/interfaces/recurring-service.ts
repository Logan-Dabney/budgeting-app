// Bills, subscriptions and paychecks found by looking for charges that repeat. RecurringService
// (../recurring-service.ts) fills these.

/** One bill or paycheck that repeats, and when it's next expected. */
export type RecurringItem = {
  key: string;
  name: string;
  category: string;
  cadence: string;
  cadence_label: string;
  /** The two days of the month, for twice-a-month ones; otherwise null. */
  month_days: number[] | null;
  amount: number;
  monthly_cost: number;
  variable: boolean;
  last_date: string;
  next_date: string;
  overdue: boolean;
  days_until: number;
  occurrences: number;
  account_id: string;
  price_change: { from: number; to: number; on: string } | null;
  transaction_ids: string[];
};

/** The bills and paychecks found. */
export type Recurring = { bills: RecurringItem[]; income: RecurringItem[] };

/** What the Bills screen shows: the transaction ids are left out. */
export type RecurringSummary = {
  bills: Omit<RecurringItem, 'transaction_ids'>[];
  income: Omit<RecurringItem, 'transaction_ids'>[];
  monthly_total: number;
};

export interface IReadonlyRecurringService {
  /** From the last two years or so of transactions, as of `today`. */
  getRecurring(today: string): Recurring;
  getRecurringSummary(today: string): RecurringSummary;
}
