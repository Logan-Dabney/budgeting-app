// Net worth now, the daily snapshot of it, and its history. NetWorthService
// (../net-worth-service.ts) fills these.
import type { NetWorthSnapshotRow } from '../../../db/types/net-worth-snapshot.ts';

/** Net worth from the account balances right now. */
export type NetWorth = {
  cash: number;
  investments: number;
  other_assets: number;
  liabilities: number;
  net_worth: number;
  /** Part of other_assets and liabilities; shown on their own, not stored in snapshots. */
  home_value: number;
  home_equity: number | null;
};

/** Today's net worth as recorded, without the home figures. */
export type RecordedNetWorth = Omit<NetWorth, 'home_value' | 'home_equity'> & { date: string };

/** Net worth now, the daily snapshots from a day on, and the change since the first. */
export type NetWorthHistory = {
  current: NetWorth;
  points: NetWorthSnapshotRow[];
  change: number;
  since: string | null;
};

export interface IReadonlyNetWorthService {
  getCurrentNetWorth(): NetWorth;
  /** From `fromDate` ('YYYY-MM-DD') on. */
  getNetWorthHistory(fromDate: string): NetWorthHistory;
}

export interface INetWorthService extends IReadonlyNetWorthService {
  /** Saves (or replaces) the day's snapshot; null when there are no accounts yet. */
  recordNetWorth(date: string): RecordedNetWorth | null;
}
