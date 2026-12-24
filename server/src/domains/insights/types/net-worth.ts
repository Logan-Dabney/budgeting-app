// The shapes NetWorthService takes and returns (../interfaces/net-worth-service.ts).
import type { AccountMadePrivate } from '../../../db/types/account.ts';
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
  /** Accounts added after `since`, oldest first. One that was removed and linked again counts, so `change` may not include it. */
  accounts_added: { name: string; date: string }[];
  /** Accounts only one person sees since a day after `since`, whose balances left net worth then. */
  went_private: AccountMadePrivate[];
};

/** Net worth at the start and end of a month or a year, from the daily snapshots, and how each part moved. */
export type NetWorthChange = {
  start: NetWorthSnapshotRow;
  end: NetWorthSnapshotRow;
  change: number;
  cash_change: number;
  investments_change: number;
  other_change: number;
  /** Positive when you owe less. */
  debt_paid_down: number;
  /** Accounts that became private in between: their balances left net worth. */
  went_private: AccountMadePrivate[];
};

/** An account that came in while net worth was being recorded. date is null when it isn't known. */
export type AddedAccount = { name: string; date: string | null };
