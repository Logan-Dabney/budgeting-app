// The alerts table. Statements run inside whatever transaction the caller has open.
import type { StatementResultingChanges } from 'node:sqlite';
import type { IAlertStore } from '../interfaces/alert-store.ts';
import type { AlertKind, AlertRow, NewAlert } from '../types/alert.ts';
import { BaseStore } from './base-store.ts';

// `:hiddenKinds` is a JSON list.
const NOT_HIDDEN = 'kind NOT IN (SELECT value FROM json_each(:hiddenKinds))';

export class AlertStore extends BaseStore implements IAlertStore {
  #newestFirst = this.db.prepare<{ limit: number; hiddenKinds: string }, AlertRow>(
    `SELECT * FROM alerts WHERE ${NOT_HIDDEN} ORDER BY id DESC LIMIT :limit`,
  );
  #unreadCount = this.db.prepare<{ hiddenKinds: string }, { n: number }>(
    `SELECT COUNT(*) AS n FROM alerts WHERE read = 0 AND ${NOT_HIDDEN}`,
  );
  #withKey = this.db.prepare<[key: string], AlertRow>('SELECT * FROM alerts WHERE key = ?');
  #insert = this.db.prepare<NewAlert>(`INSERT OR IGNORE INTO alerts (key, kind, title, body, data, url)
        VALUES (:key, :kind, :title, :body, :data, :url)`);
  #markAllRead = this.db.prepare<{ hiddenKinds: string }>(
    `UPDATE alerts SET read = 1 WHERE read = 0 AND ${NOT_HIDDEN}`,
  );
  #deleteAll = this.db.prepare('DELETE FROM alerts');

  getAlertsNewestFirst(limit: number, hiddenKinds: readonly AlertKind[] = []): AlertRow[] {
    return this.#newestFirst.all({ limit, hiddenKinds: JSON.stringify(hiddenKinds) });
  }

  getUnreadAlertCount(hiddenKinds: readonly AlertKind[] = []): number {
    return this.#unreadCount.getOrThrow({ hiddenKinds: JSON.stringify(hiddenKinds) }).n;
  }

  hasAlertWithKey(key: string): boolean {
    return Boolean(this.#withKey.get(key));
  }

  getAlertWithKey(key: string): AlertRow | undefined {
    return this.#withKey.get(key);
  }

  insertAlert(alert: NewAlert): StatementResultingChanges {
    return this.#insert.run({
      key: alert.key,
      kind: alert.kind,
      title: alert.title,
      body: alert.body,
      data: alert.data,
      url: alert.url,
    });
  }

  markAllAlertsRead(hiddenKinds: readonly AlertKind[] = []): void {
    this.#markAllRead.run({ hiddenKinds: JSON.stringify(hiddenKinds) });
  }

  deleteAllAlerts(): void {
    this.#deleteAll.run();
  }
}
