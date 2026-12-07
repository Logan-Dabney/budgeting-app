// The alerts table. Statements run inside whatever transaction the caller has open.
import type { StatementResultingChanges } from 'node:sqlite';
import type { IAlertStore } from '../interfaces/alert-store.ts';
import type { AlertRow, NewAlert } from '../types/alert.ts';
import { BaseStore } from './base-store.ts';

export class AlertStore extends BaseStore implements IAlertStore {
  #newestFirst = this.db.prepare<[limit: number], AlertRow>('SELECT * FROM alerts ORDER BY id DESC LIMIT ?');
  #unreadCount = this.db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM alerts WHERE read = 0');
  #withKey = this.db.prepare<[key: string]>('SELECT 1 FROM alerts WHERE key = ?');
  #insert = this.db.prepare<NewAlert>(`INSERT OR IGNORE INTO alerts (key, kind, title, body, data, url)
        VALUES (:key, :kind, :title, :body, :data, :url)`);
  #markAllRead = this.db.prepare('UPDATE alerts SET read = 1 WHERE read = 0');
  #deleteAll = this.db.prepare('DELETE FROM alerts');

  getAlertsNewestFirst(limit: number): AlertRow[] {
    return this.#newestFirst.all(limit);
  }

  getUnreadAlertCount(): number {
    return this.#unreadCount.getAggregate().n;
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
