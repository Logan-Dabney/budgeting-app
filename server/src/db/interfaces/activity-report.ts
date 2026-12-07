// The Activity list (domains/transactions/transactions.ts listTransactions): transactions with
// their account, category, tax tag and receipt count, filtered on each call.
import type { ActivityFilter, ActivityRow } from '../types/activity-report.ts';

export interface IReadonlyActivityReport {
  /** The newest `limit` transactions that match. */
  getActivityNewestFirst(filter: ActivityFilter, limit: number): ActivityRow[];
}
