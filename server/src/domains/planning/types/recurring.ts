// The shapes RecurringService takes and returns (../interfaces/recurring-service.ts).

import type { PaySchedule } from './pay-schedule.ts';

/** One bill or paycheck that repeats, and when it's next expected. */
export type RecurringItem = {
  key: string;
  name: string;
  category: string | null;
  cadence: string;
  cadence_label: string;
  /** The two days of the month, for twice-a-month ones; otherwise null. */
  month_days: number[] | null;
  /** When it's paid, for a paycheck whose schedule was found; otherwise dates follow the cadence. */
  schedule: PaySchedule | null;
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
  /** The sinking fund that paid for the last one. */
  fund_id: number | null;
  price_change: { from: number; to: number; on: string } | null;
  transaction_ids: string[];
};

/** The bills and paychecks found. */
export type Recurring = {
  bills: RecurringItem[];
  income: RecurringItem[];
  /**
   * The usual monthly payment to each credit card. Empty when a card has none that is regular: then
   * card spending counts as it happens instead.
   */
  card_payments: RecurringItem[];
};

/** The bills of a past stretch: what they charged, and the ones that went up. */
export type PastBills = {
  transaction_ids: Set<string>;
  price_changes: { name: string; from: number; to: number; on: string }[];
};

/** What the Bills screen shows: the transaction ids, pay schedules and funds are left out. */
export type RecurringSummary = {
  bills: Omit<RecurringItem, 'transaction_ids' | 'schedule' | 'fund_id'>[];
  income: Omit<RecurringItem, 'transaction_ids' | 'schedule' | 'fund_id'>[];
  monthly_total: number;
};

/** The bills and paychecks still to come in today's month (getRecurringLeftThisMonth). */
export type RecurringLeft = {
  /** Every bill, with this month's pending charges added to its transaction_ids. */
  bills: RecurringItem[];
  bills_due: number;
  income_expected: number;
};
