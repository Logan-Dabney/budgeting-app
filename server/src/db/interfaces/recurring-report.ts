// Recurring bills and paychecks (domains/planning/recurring-service.ts): the transactions they're
// spotted in.
import type { RecurringCandidate } from '../types/recurring-report.ts';

export interface IReadonlyRecurringReport {
  /** Whole transactions from that day on, with their category. */
  getTransactionsSince(date: string): RecurringCandidate[];
}
