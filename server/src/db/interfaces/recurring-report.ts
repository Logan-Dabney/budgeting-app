// Recurring bills and paychecks (domains/planning/recurring-service.ts): the transactions they're
// spotted in.
import type { RecurringCandidate } from '../types/recurring-report.ts';

export interface IReadonlyRecurringReport {
  /** Whole transactions from that day on, with their category. For what comes next: none of an account that is private by now. */
  getTransactionsSince(date: string): RecurringCandidate[];
  /** The same for what was: also those from before an account was private. */
  getPastTransactionsSince(date: string): RecurringCandidate[];
}
