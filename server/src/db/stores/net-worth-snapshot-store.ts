// The net_worth_snapshots table. Statements run inside whatever transaction the caller has open.
import type { INetWorthSnapshotStore } from '../interfaces/net-worth-snapshot-store.ts';
import type { NetWorthSnapshotRow } from '../types/net-worth-snapshot.ts';
import { UsesDatabase } from '../database.ts';

export class NetWorthSnapshotStore extends UsesDatabase implements INetWorthSnapshotStore {
  #from = this.db.prepare<[fromDate: string], NetWorthSnapshotRow>(
    'SELECT * FROM net_worth_snapshots WHERE date >= ? ORDER BY date',
  );
  #lastBefore = this.db.prepare<[date: string], NetWorthSnapshotRow>(
    'SELECT * FROM net_worth_snapshots WHERE date < ? ORDER BY date DESC LIMIT 1',
  );
  #lastOnOrBefore = this.db.prepare<[date: string], NetWorthSnapshotRow>(
    'SELECT * FROM net_worth_snapshots WHERE date <= ? ORDER BY date DESC LIMIT 1',
  );
  #firstBetween = this.db.prepare<{ from: string; to: string }, NetWorthSnapshotRow>(
    'SELECT * FROM net_worth_snapshots WHERE date BETWEEN :from AND :to ORDER BY date LIMIT 1',
  );
  #on = this.db.prepare<[date: string]>('SELECT 1 FROM net_worth_snapshots WHERE date = ?');
  #upsert = this.db
    .prepare<NetWorthSnapshotRow>(`INSERT INTO net_worth_snapshots (date, cash, investments, other_assets, liabilities, net_worth)
        VALUES (:date, :cash, :investments, :other_assets, :liabilities, :net_worth)
        ON CONFLICT(date) DO UPDATE SET cash = excluded.cash, investments = excluded.investments,
          other_assets = excluded.other_assets, liabilities = excluded.liabilities, net_worth = excluded.net_worth`);
  #deleteAll = this.db.prepare('DELETE FROM net_worth_snapshots');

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
