// The net_worth_snapshots table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { INetWorthSnapshotStore } from '../interfaces/net-worth-snapshot-store.ts';
import type { NetWorthSnapshotRow } from '../types/net-worth-snapshot.ts';
import { Statement } from '../statement.ts';

export class NetWorthSnapshotStore implements INetWorthSnapshotStore {
  #from: Statement<[fromDate: string], NetWorthSnapshotRow>;
  #lastBefore: Statement<[date: string], NetWorthSnapshotRow>;
  #lastOnOrBefore: Statement<[date: string], NetWorthSnapshotRow>;
  #firstBetween: Statement<{ from: string; to: string }, NetWorthSnapshotRow>;
  #on: Statement<[date: string]>;
  #upsert: Statement<NetWorthSnapshotRow>;
  #deleteAll: Statement;

  constructor(db: DatabaseSync) {
    this.#from = new Statement(db, 'SELECT * FROM net_worth_snapshots WHERE date >= ? ORDER BY date');
    this.#lastBefore = new Statement(db, 'SELECT * FROM net_worth_snapshots WHERE date < ? ORDER BY date DESC LIMIT 1');
    this.#lastOnOrBefore = new Statement(
      db,
      'SELECT * FROM net_worth_snapshots WHERE date <= ? ORDER BY date DESC LIMIT 1',
    );
    this.#firstBetween = new Statement(
      db,
      'SELECT * FROM net_worth_snapshots WHERE date BETWEEN :from AND :to ORDER BY date LIMIT 1',
    );
    this.#on = new Statement(db, 'SELECT 1 FROM net_worth_snapshots WHERE date = ?');
    this.#upsert = new Statement(
      db,
      `INSERT INTO net_worth_snapshots (date, cash, investments, other_assets, liabilities, net_worth)
        VALUES (:date, :cash, :investments, :other_assets, :liabilities, :net_worth)
        ON CONFLICT(date) DO UPDATE SET cash = excluded.cash, investments = excluded.investments,
          other_assets = excluded.other_assets, liabilities = excluded.liabilities, net_worth = excluded.net_worth`,
    );
    this.#deleteAll = new Statement(db, 'DELETE FROM net_worth_snapshots');
  }

  getNetWorthSnapshotsFrom(fromDate: string): NetWorthSnapshotRow[] {
    return this.#from.all(fromDate);
  }

  getLastNetWorthSnapshotBefore(date: string): NetWorthSnapshotRow | undefined {
    return this.#lastBefore.get(date);
  }

  getLastNetWorthSnapshotOnOrBefore(date: string): NetWorthSnapshotRow | undefined {
    return this.#lastOnOrBefore.get(date);
  }

  getFirstNetWorthSnapshotBetween(from: string, to: string): NetWorthSnapshotRow | undefined {
    return this.#firstBetween.get({ from, to });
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
