// The alerts table: alerts raised by the checks (domains/alerts/alert-service.ts,
// domains/insights/monthly-report-service.ts) and the alert list in the app (api/alerts.ts).
import type { StatementResultingChanges } from 'node:sqlite';
import type { AlertRow, NewAlert } from '../types/alert.ts';

export interface IReadonlyAlertStore {
  /** At most `limit` alerts, newest first. */
  getAlertsNewestFirst(limit: number): AlertRow[];
  getUnreadAlertCount(): number;
  /** True when an alert with this key was raised before. */
  hasAlertWithKey(key: string): boolean;
}

export interface IAlertStore extends IReadonlyAlertStore {
  /**
   * Adds the alert unless one with its key exists. changes is 0 when it did,
   * and lastInsertRowid is the new alert's id when it didn't.
   */
  insertAlert(alert: NewAlert): StatementResultingChanges;
  markAllAlertsRead(): void;
  deleteAllAlerts(): void;
}
