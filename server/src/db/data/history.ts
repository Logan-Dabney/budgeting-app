// Daily net worth snapshots (net_worth_snapshots), for the history chart and
// the monthly report. Each kind of caller gets its own part: recording and
// recording, reading and clearing snapshots. Statements run inside whatever
// transaction() the caller has open, as before.
import type { DatabaseSync } from 'node:sqlite';
import { rows } from '../rows.ts';

/** A net_worth_snapshots row: one day's totals. */
export interface SnapshotRow {
  /** 'YYYY-MM-DD'. */
  date: string;
  cash: number;
  investments: number;
  other_assets: number;
  liabilities: number;
  net_worth: number;
}

/** Recording and reading snapshots (domains/insights/networth.ts, jobs/scheduler.ts). */
export interface NetWorthHistoryStore {
  /** Replaces the day's snapshot if there is one. */
  record(s: SnapshotRow): void;
  /** From that day on, oldest first. */
  since(fromDate: string): SnapshotRow[];
  has(date: string): boolean;
  deleteAllSnapshots(): void;
}

export function historyData(db: DatabaseSync) {
  const record = db.prepare(
    `INSERT INTO net_worth_snapshots (date, cash, investments, other_assets, liabilities, net_worth)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(date) DO UPDATE SET cash = excluded.cash, investments = excluded.investments,
      other_assets = excluded.other_assets, liabilities = excluded.liabilities, net_worth = excluded.net_worth`,
  );
  const since = db.prepare('SELECT * FROM net_worth_snapshots WHERE date >= ? ORDER BY date');
  const has = db.prepare('SELECT 1 FROM net_worth_snapshots WHERE date = ?');
  const deleteAll = db.prepare('DELETE FROM net_worth_snapshots');

  return {
    netWorth: {
      record(s) {
        record.run(s.date, s.cash, s.investments, s.other_assets, s.liabilities, s.net_worth);
      },
      since: (fromDate) => rows<SnapshotRow>(since.all(fromDate)),
      has: (date) => Boolean(has.get(date)),
      deleteAllSnapshots: () => void deleteAll.run(),
    },
  } satisfies {
    netWorth: NetWorthHistoryStore;
  };
}
