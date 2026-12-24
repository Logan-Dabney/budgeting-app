// The alerts table: alerts raised by the checks (domains/alerts/alert-service.ts,
// domains/insights/monthly-report-service.ts) and the alert list in the app (api/alerts.ts).
import type { StatementResultingChanges } from 'node:sqlite';
import type { AlertReader, AlertRow, NewAlert } from '../types/alert.ts';

export interface IReadonlyAlertStore {
  /** At most `limit` of the alerts this person sees, newest first. */
  getAlertsNewestFirst(reader: AlertReader, limit: number): AlertRow[];
  getUnreadAlertCount(reader: AlertReader): number;
  /** True when an alert with this key was raised before. */
  hasAlertWithKey(key: string): boolean;
  getAlertWithKey(key: string): AlertRow | undefined;
}

export interface IAlertStore extends IReadonlyAlertStore {
  /**
   * Adds the alert unless one with its key exists. changes is 0 when it did,
   * and lastInsertRowid is the new alert's id when it didn't.
   */
  insertAlert(alert: NewAlert): StatementResultingChanges;
  /** The ones this person sees, read for everyone who sees them. */
  markAllAlertsRead(reader: AlertReader): void;
  deleteAlertWithKey(key: string): void;
  deleteAllAlerts(): void;
}
