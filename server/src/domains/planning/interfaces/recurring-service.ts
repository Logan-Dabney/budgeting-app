// Bills, subscriptions and paychecks found by looking for charges that repeat. RecurringService
// (../recurring-service.ts) fills these.
import type { Recurring, RecurringLeft, RecurringSummary } from '../types/recurring.ts';

export interface IReadonlyRecurringService {
  /** From the last two years or so of transactions, as of `today`. */
  getRecurring(today: string): Recurring;
  getRecurringSummary(today: string): RecurringSummary;
  /** The bills and paychecks still to come in today's month, late ones included, pending ones counted as paid. */
  getRecurringLeftThisMonth(today: string): RecurringLeft;
}
