// The net_worth_snapshots table: one row of totals per day, for the history
// chart (domains/insights/net-worth-service.ts) and the monthly report (domains/insights/monthly-report-service.ts).
import type { NetWorthSnapshotRow } from '../types/net-worth-snapshot.ts';

export interface IReadonlyNetWorthSnapshotStore {
  /** From that day on, oldest first. */
  getNetWorthSnapshotsFrom(fromDate: string): NetWorthSnapshotRow[];
  /** The last snapshot before that day. */
  getLastNetWorthSnapshotBefore(date: string): NetWorthSnapshotRow | undefined;
  /** The last snapshot on or before that day. */
  getLastNetWorthSnapshotOnOrBefore(date: string): NetWorthSnapshotRow | undefined;
  /** The first snapshot between two days (inclusive). */
  getFirstNetWorthSnapshotBetween(from: string, to: string): NetWorthSnapshotRow | undefined;
  hasNetWorthSnapshotOn(date: string): boolean;
}

export interface INetWorthSnapshotStore extends IReadonlyNetWorthSnapshotStore {
  /** Replaces the day's snapshot if there is one. */
  upsertNetWorthSnapshot(snapshot: NetWorthSnapshotRow): void;
  deleteAllNetWorthSnapshots(): void;
}
