// What the alert service takes and returns (domains/alerts/interfaces/alert-service.ts).
import type { AlertKind, AlertRow } from '../../../db/types/alert.ts';

/** An alert to raise. Its key stops the same alert being raised twice. */
export type AlertCandidate = {
  key: string;
  kind: AlertKind;
  title: string;
  body: string;
  /** Saved as JSON, e.g. the full weekly digest. */
  data?: unknown;
  /** Where tapping it goes in the app. */
  url?: string | null;
  /** Who it is for; everyone when left out. */
  person_id?: number | null;
};

/** An alert just raised, with its new id. */
export type RaisedAlert = AlertCandidate & { id: number };

/** An alert as the inbox shows it: its data parsed and read as true or false. */
export type InboxAlert = Omit<AlertRow, 'data' | 'read'> & {
  data: unknown;
  read: boolean;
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
  /** What others have owed you for more than two weeks, oldest charge first. */
  still_owed: { owed_by: string; name: string; amount: number; date: string }[];
  headline: string;
};
