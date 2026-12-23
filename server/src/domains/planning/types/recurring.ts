// The shapes RecurringService takes and returns (../interfaces/recurring-service.ts).

/** One bill or paycheck that repeats, and when it's next expected. */
export type RecurringItem = {
  key: string;
  name: string;
  category: string | null;
  cadence: string;
  cadence_label: string;
  /** The two days of the month, for twice-a-month ones; otherwise null. */
  month_days: number[] | null;
  amount: number;
  monthly_cost: number;
  variable: boolean;
  /** The first charge or paycheck found. */
  first_date: string;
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

/** The bills of a past stretch: what they charged, and the ones that went up. */
export type PastBills = {
  transaction_ids: Set<string>;
  price_changes: { name: string; from: number; to: number; on: string }[];
};

/** What the Bills screen shows: the transaction ids are left out. */
export type RecurringSummary = {
  bills: Omit<RecurringItem, 'transaction_ids'>[];
  income: Omit<RecurringItem, 'transaction_ids'>[];
  monthly_total: number;
};

/** The bills and paychecks still to come in today's month (getRecurringLeftThisMonth). */
export type RecurringLeft = {
  /** Every bill, with this month's pending charges added to its transaction_ids. */
  bills: RecurringItem[];
  bills_due: number;
  income_expected: number;
};
