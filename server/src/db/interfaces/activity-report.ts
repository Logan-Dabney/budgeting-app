// The Activity list (domains/transactions/transaction-service.ts getTransactions): transactions with
// their account, category, tax tag and receipt count, filtered on each call.
import type { MonthToCheck } from '../../../../shared/types/transactions.ts';
import type { ActivityFilter, ActivityRow } from '../types/activity-report.ts';

export interface IReadonlyActivityReport {
  /** The newest `limit` transactions that match. */
  getActivityNewestFirst(filter: ActivityFilter, limit: number): ActivityRow[];
  /** How many between two days (inclusive) are still for this person to check, each month that has some. */
  countToCheckByMonth(from: string, to: string, viewerId: number): MonthToCheck[];
}
