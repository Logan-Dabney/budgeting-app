// The alerts table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementResultingChanges, StatementSync } from 'node:sqlite';
import type { IAlertStore } from '../interfaces/alert-store.ts';
import type { AlertRow, NewAlert } from '../types/alert.ts';
import { rows } from '../rows.ts';

export class AlertStore implements IAlertStore {
  #newestFirst: StatementSync;
  #unreadCount: StatementSync;
  #withKey: StatementSync;
  #insert: StatementSync;
  #markAllRead: StatementSync;
  #deleteAll: StatementSync;

  constructor(db: DatabaseSync) {
    this.#newestFirst = db.prepare('SELECT * FROM alerts ORDER BY id DESC LIMIT ?');
    this.#unreadCount = db.prepare('SELECT COUNT(*) AS n FROM alerts WHERE read = 0');
    this.#withKey = db.prepare('SELECT 1 FROM alerts WHERE key = ?');
    this.#insert = db.prepare(
      `INSERT OR IGNORE INTO alerts (key, kind, title, body, data, url)
        VALUES (:key, :kind, :title, :body, :data, :url)`,
    );
    this.#markAllRead = db.prepare('UPDATE alerts SET read = 1 WHERE read = 0');
    this.#deleteAll = db.prepare('DELETE FROM alerts');
  }

  getAlertsNewestFirst(limit: number): AlertRow[] {
    return rows<AlertRow>(this.#newestFirst.all(limit));
  }

  getUnreadAlertCount(): number {
    return this.#unreadCount.get().n as number;
  }

  hasAlertWithKey(key: string): boolean {
    return Boolean(this.#withKey.get(key));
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

  markAllAlertsRead(): void {
    this.#markAllRead.run();
  }

  deleteAllAlerts(): void {
    this.#deleteAll.run();
  }
}
