// Alerts (category near its limit, large charges, price increases, low balance ahead), the
// weekly digest, and the alerts inbox. AlertService (../alert-service.ts) fills these; the shapes
// they take and return are in ../types/alert.ts.
import type { Recurring } from '../../planning/types/recurring.ts';
import type { SignedInPerson } from '../../auth/types/passkey.ts';
import type { AlertCandidate, RaisedAlert, InboxAlert, WeeklyDigest } from '../types/alert.ts';

export interface IReadonlyAlertService {
  /**
   * The newest alerts (at most 200; 50 when limit isn't a number) and how many are unread. Only
   * the owner gets the ones about looking after the server (OWNER_ALERT_KINDS), and nobody gets
   * one that is for someone else.
   */
  getAlertInbox(person: SignedInPerson, limit: unknown): { unread: number; alerts: InboxAlert[] };
  /** The digest for the week (Monday to Sunday) that holds `today`. */
  getWeeklyDigest(today: string, options?: { recurring?: Recurring }): WeeklyDigest;
}

export interface IAlertService extends IReadonlyAlertService {
  /** Marks what this person can see as read, for everyone. */
  markAllAlertsRead(person: SignedInPerson): void;
  /** Saves the alerts not raised before (by key); returns only the new ones. */
  addAlerts(candidates: AlertCandidate[]): RaisedAlert[];
  /** Takes back alerts about something that was undone, by key. */
  removeAlerts(keys: string[]): void;
  /** Raises the budget, large charge, price and low balance alerts due today; returns only the new ones. */
  checkAlerts(today: string, options?: { recurring?: Recurring }): RaisedAlert[];
  /** Raises this week's digest alert, once per week; returns it, or nothing when it was raised before. */
  createDigestAlert(today: string): RaisedAlert[];
  /** Re-checks alerts now (they also run after every sync) and sends the new ones to the phones. */
  checkAlertsNow(today: string): Promise<{ created: number }>;
}
