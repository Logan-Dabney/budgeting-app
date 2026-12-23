// Bills, subscriptions and paychecks found by looking for charges that repeat. RecurringService
// (../recurring-service.ts) fills these.
import type { PastBills, Recurring, RecurringLeft, RecurringSummary } from '../types/recurring.ts';

export interface IReadonlyRecurringService {
  /** From the last two years or so of transactions, as of `today` (the real one: later charges count too). */
  getRecurring(today: string): Recurring;
  /**
   * The bills there were on each of `days` (past days, such as each month's last), going by the charges up to that
   * day, and what they charged. A bill found by `today` counts too: one that began just before `days` had too few
   * charges then. Its price changes don't.
   */
  getPastBills(days: string[], today: string): PastBills;
  getRecurringSummary(today: string): RecurringSummary;
  /** The bills and paychecks still to come in today's month, late ones included, pending ones counted as paid. */
  getRecurringLeftThisMonth(today: string): RecurringLeft;
}
