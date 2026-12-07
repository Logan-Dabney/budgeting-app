// The Activity list (domains/transactions/transaction-service.ts getTransactions): transactions with
// their account, category, tax tag and receipt count, filtered on each call.
import type { ActivityFilter, ActivityRow } from '../types/activity-report.ts';

export interface IReadonlyActivityReport {
  /** The newest `limit` transactions that match. */
  getActivityNewestFirst(filter: ActivityFilter, limit: number): ActivityRow[];
}
