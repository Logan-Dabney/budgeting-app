// Net worth now, the daily snapshot of it, and its history. NetWorthService
// (../net-worth-service.ts) fills these.
import type { AddedAccount, NetWorth, NetWorthChange, RecordedNetWorth, NetWorthHistory } from '../types/net-worth.ts';

export interface IReadonlyNetWorthService {
  getCurrentNetWorth(): NetWorth;
  /** From `fromDate` ('YYYY-MM-DD') on. */
  getNetWorthHistory(fromDate: string): NetWorthHistory;
  /** How it moved between two days, from the daily snapshots; null with fewer than two of them. */
  getNetWorthChange(from: string, to: string): NetWorthChange | null;
  /**
   * The accounts added after the day `after`, up to `to`, oldest first; then those that may have been, when the
   * day they were added isn't known.
   */
  getAccountsAddedBetween(after: string, to: string): AddedAccount[];
}

export interface INetWorthService extends IReadonlyNetWorthService {
  /** Saves (or replaces) the day's snapshot; null when there are no accounts yet. */
  recordNetWorth(date: string): RecordedNetWorth | null;
}
