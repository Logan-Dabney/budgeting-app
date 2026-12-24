// Alerts (category near its limit, large charges, price increases, low balance ahead), the
// weekly digest, and the alerts inbox. AlertService (../alert-service.ts) fills these; the shapes
// they take and return are in ../types/alert.ts.
import type { Recurring } from '../../planning/types/recurring.ts';
import type { PersonRole } from '../../../../../shared/types/people.ts';
import type { AlertCandidate, RaisedAlert, InboxAlert, WeeklyDigest } from '../types/alert.ts';

export interface IReadonlyAlertService {
  /**
   * The newest alerts (at most 200; 50 when limit isn't a number) and how many are unread. Only
   * the owner gets the ones about looking after the server (OWNER_ALERT_KINDS).
   */
  getAlertInbox(role: PersonRole, limit: unknown): { unread: number; alerts: InboxAlert[] };
  /** The digest for the week (Monday to Sunday) that holds `today`. */
  getWeeklyDigest(today: string, options?: { recurring?: Recurring }): WeeklyDigest;
}

export interface IAlertService extends IReadonlyAlertService {
  /** Marks what someone with this role can see as read, for everyone. */
  markAllAlertsRead(role: PersonRole): void;
  /** Saves the alerts not raised before (by key); returns only the new ones. */
  addAlerts(candidates: AlertCandidate[]): RaisedAlert[];
  /** Raises the alerts due today, such as a budget near its limit or a bank to sign in to; returns only the new ones. */
  checkAlerts(today: string, options?: { recurring?: Recurring }): RaisedAlert[];
  /** Raises this week's digest alert, once per week; returns it, or nothing when it was raised before. */
  createDigestAlert(today: string): RaisedAlert[];
  /** Re-checks alerts now (they also run after every sync) and sends the new ones to the phones. */
  checkAlertsNow(today: string): Promise<{ created: number }>;
}
