// The alerts table. Statements run inside whatever transaction the caller has open.
import type { StatementResultingChanges } from 'node:sqlite';
import type { IAlertStore } from '../interfaces/alert-store.ts';
import type { AlertReader, AlertRow, NewAlert } from '../types/alert.ts';
import { BaseStore } from './base-store.ts';

// What one person sees: the alerts for everyone and their own. `:hiddenKinds` is a JSON list.
const VISIBLE = `(person_id IS NULL OR person_id = :personId)
  AND kind NOT IN (SELECT value FROM json_each(:hiddenKinds))`;
type VisibleValues = { personId: number; hiddenKinds: string };
const visibleValues = ({ personId, hiddenKinds }: AlertReader): VisibleValues => ({
  personId,
  hiddenKinds: JSON.stringify(hiddenKinds),
});

export class AlertStore extends BaseStore implements IAlertStore {
  #newestFirst = this.db.prepare<VisibleValues & { limit: number }, AlertRow>(
    `SELECT * FROM alerts WHERE ${VISIBLE} ORDER BY id DESC LIMIT :limit`,
  );
  #unreadCount = this.db.prepare<VisibleValues, { n: number }>(
    `SELECT COUNT(*) AS n FROM alerts WHERE read = 0 AND ${VISIBLE}`,
  );
  #withKey = this.db.prepare<[key: string], AlertRow>('SELECT * FROM alerts WHERE key = ?');
  #insert = this.db.prepare<
    Required<NewAlert>
  >(`INSERT OR IGNORE INTO alerts (key, kind, title, body, data, url, person_id)
        VALUES (:key, :kind, :title, :body, :data, :url, :person_id)`);
  #markAllRead = this.db.prepare<VisibleValues>(`UPDATE alerts SET read = 1 WHERE read = 0 AND ${VISIBLE}`);
  #deleteWithKey = this.db.prepare<[key: string]>('DELETE FROM alerts WHERE key = ?');
  #deleteAll = this.db.prepare('DELETE FROM alerts');

  getAlertsNewestFirst(reader: AlertReader, limit: number): AlertRow[] {
    return this.#newestFirst.all({ limit, ...visibleValues(reader) });
  }

  getUnreadAlertCount(reader: AlertReader): number {
    return this.#unreadCount.getOrThrow(visibleValues(reader)).n;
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
      person_id: alert.person_id ?? null,
    });
  }

  markAllAlertsRead(reader: AlertReader): void {
    this.#markAllRead.run(visibleValues(reader));
  }

  deleteAlertWithKey(key: string): void {
    this.#deleteWithKey.run(key);
  }

  deleteAllAlerts(): void {
    this.#deleteAll.run();
  }
}
