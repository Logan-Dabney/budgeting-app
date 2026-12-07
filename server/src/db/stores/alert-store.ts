// The alerts table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementResultingChanges } from 'node:sqlite';
import type { IAlertStore } from '../interfaces/alert-store.ts';
import type { AlertRow, NewAlert } from '../types/alert.ts';
import { Statement } from '../statement.ts';

export class AlertStore implements IAlertStore {
  #newestFirst: Statement<[limit: number], AlertRow>;
  #unreadCount: Statement<[], { n: number }>;
  #withKey: Statement<[key: string]>;
  #insert: Statement<NewAlert>;
  #markAllRead: Statement;
  #deleteAll: Statement;

  constructor(db: DatabaseSync) {
    this.#newestFirst = new Statement(db, 'SELECT * FROM alerts ORDER BY id DESC LIMIT ?');
    this.#unreadCount = new Statement(db, 'SELECT COUNT(*) AS n FROM alerts WHERE read = 0');
    this.#withKey = new Statement(db, 'SELECT 1 FROM alerts WHERE key = ?');
    this.#insert = new Statement(
      db,
      `INSERT OR IGNORE INTO alerts (key, kind, title, body, data, url)
        VALUES (:key, :kind, :title, :body, :data, :url)`,
    );
    this.#markAllRead = new Statement(db, 'UPDATE alerts SET read = 1 WHERE read = 0');
    this.#deleteAll = new Statement(db, 'DELETE FROM alerts');
  }

  getAlertsNewestFirst(limit: number): AlertRow[] {
    return this.#newestFirst.all(limit);
  }

  getUnreadAlertCount(): number {
    return this.#unreadCount.get().n;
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
