// Alerts (category near its limit, large charges, price increases, low balance ahead), the
// weekly digest, and the alerts inbox. AlertService (../alert-service.ts) fills these.
import type { Recurring } from '../../planning/interfaces/recurring-service.ts';

/** An alert to raise. Its key stops the same alert being raised twice. */
export type AlertCandidate = {
  key: string;
  kind: string;
  title: string;
  body: string;
  /** Saved as JSON, e.g. the full weekly digest. */
  data?: unknown;
  /** Where tapping it goes in the app. */
  url?: string | null;
};

/** An alert just raised, with its new id. */
export type RaisedAlert = AlertCandidate & { id: number };

/** An alert as the inbox shows it: its data parsed and read as true or false. */
export type InboxAlert = {
  id: number;
  key: string;
  kind: string;
  title: string;
  body: string;
  data: unknown;
  url: string | null;
  read: boolean;
  created_at: string;
};

/** The week's spending against a typical week, the month so far, and what stood out. */
export type WeeklyDigest = {
  week: { from: string; to: string };
  spent: number;
  typical_week: number;
  compare: string;
  top_categories: { name: string; amount: number }[];
  bills_paid: { name: string; amount: number; date: string }[];
  month: { month: string; spent: number; budgeted: number; left: number; days_left: number };
  ahead_of_pace: { name: string; spent: number; budget: number; percent: number }[];
  unusual: { name: string; amount: number; date: string; reason: string }[];
  upcoming_bills: { name: string; amount: number; date: string }[];
  price_increases: { name: string; from: number; to: number; on: string }[];
  headline: string;
};

export interface IReadonlyAlertService {
  /** The newest alerts (at most 200; 50 when limit isn't a number) and how many are unread. */
  getAlertInbox(limit: unknown): { unread: number; alerts: InboxAlert[] };
  /** The digest for the week (Monday to Sunday) that holds `today`. */
  getWeeklyDigest(today: string, options?: { recurring?: Recurring }): WeeklyDigest;
}

export interface IAlertService extends IReadonlyAlertService {
  markAllAlertsRead(): void;
  /** Saves the alerts not raised before (by key); returns only the new ones. */
  addAlerts(candidates: AlertCandidate[]): RaisedAlert[];
  /** Raises the budget, large charge, price and low balance alerts due today; returns only the new ones. */
  checkAlerts(today: string, options?: { recurring?: Recurring }): RaisedAlert[];
  /** Raises this week's digest alert, once per week; returns it, or nothing when it was raised before. */
  createDigestAlert(today: string): RaisedAlert[];
  /** Re-checks alerts now (they also run after every sync) and sends the new ones to the phones. */
  checkAlertsNow(today: string): Promise<{ created: number }>;
}
