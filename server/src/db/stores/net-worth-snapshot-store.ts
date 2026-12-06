// The net_worth_snapshots table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { INetWorthSnapshotStore } from '../interfaces/net-worth-snapshot-store.ts';
import type { NetWorthSnapshotRow } from '../types/net-worth-snapshot.ts';
import { row, rows } from '../rows.ts';

export class NetWorthSnapshotStore implements INetWorthSnapshotStore {
  #from: StatementSync;
  #lastBefore: StatementSync;
  #lastOnOrBefore: StatementSync;
  #firstBetween: StatementSync;
  #on: StatementSync;
  #upsert: StatementSync;
  #deleteAll: StatementSync;

  constructor(db: DatabaseSync) {
    this.#from = db.prepare('SELECT * FROM net_worth_snapshots WHERE date >= ? ORDER BY date');
    this.#lastBefore = db.prepare('SELECT * FROM net_worth_snapshots WHERE date < ? ORDER BY date DESC LIMIT 1');
    this.#lastOnOrBefore = db.prepare('SELECT * FROM net_worth_snapshots WHERE date <= ? ORDER BY date DESC LIMIT 1');
    this.#firstBetween = db.prepare(
      'SELECT * FROM net_worth_snapshots WHERE date BETWEEN :from AND :to ORDER BY date LIMIT 1',
    );
    this.#on = db.prepare('SELECT 1 FROM net_worth_snapshots WHERE date = ?');
    this.#upsert = db.prepare(
      `INSERT INTO net_worth_snapshots (date, cash, investments, other_assets, liabilities, net_worth)
        VALUES (:date, :cash, :investments, :other_assets, :liabilities, :net_worth)
        ON CONFLICT(date) DO UPDATE SET cash = excluded.cash, investments = excluded.investments,
          other_assets = excluded.other_assets, liabilities = excluded.liabilities, net_worth = excluded.net_worth`,
    );
    this.#deleteAll = db.prepare('DELETE FROM net_worth_snapshots');
  }

  getNetWorthSnapshotsFrom(fromDate: string): NetWorthSnapshotRow[] {
    return rows<NetWorthSnapshotRow>(this.#from.all(fromDate));
  }

  getLastNetWorthSnapshotBefore(date: string): NetWorthSnapshotRow | undefined {
    return row<NetWorthSnapshotRow>(this.#lastBefore.get(date));
  }

  getLastNetWorthSnapshotOnOrBefore(date: string): NetWorthSnapshotRow | undefined {
    return row<NetWorthSnapshotRow>(this.#lastOnOrBefore.get(date));
  }

  getFirstNetWorthSnapshotBetween(from: string, to: string): NetWorthSnapshotRow | undefined {
    return row<NetWorthSnapshotRow>(this.#firstBetween.get({ from, to }));
  }

  hasNetWorthSnapshotOn(date: string): boolean {
    return Boolean(this.#on.get(date));
  }

  upsertNetWorthSnapshot(snapshot: NetWorthSnapshotRow): void {
    this.#upsert.run({
      date: snapshot.date,
      cash: snapshot.cash,
      investments: snapshot.investments,
      other_assets: snapshot.other_assets,
      liabilities: snapshot.liabilities,
      net_worth: snapshot.net_worth,
    });
  }

  deleteAllNetWorthSnapshots(): void {
    this.#deleteAll.run();
  }
}
