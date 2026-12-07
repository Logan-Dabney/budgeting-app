// Net worth now, the daily snapshot of it, and its history. NetWorthService
// (../net-worth-service.ts) fills these.
import type { NetWorth, RecordedNetWorth, NetWorthHistory } from '../types/net-worth.ts';

export interface IReadonlyNetWorthService {
  getCurrentNetWorth(): NetWorth;
  /** From `fromDate` ('YYYY-MM-DD') on. */
  getNetWorthHistory(fromDate: string): NetWorthHistory;
}

export interface INetWorthService extends IReadonlyNetWorthService {
  /** Saves (or replaces) the day's snapshot; null when there are no accounts yet. */
  recordNetWorth(date: string): RecordedNetWorth | null;
}
