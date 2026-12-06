// Rows of the net_worth_snapshots table: one day's totals.

/** A net_worth_snapshots row. */
export type NetWorthSnapshotRow = {
  /** 'YYYY-MM-DD'. */
  date: string;
  cash: number;
  investments: number;
  other_assets: number;
  liabilities: number;
  net_worth: number;
};
