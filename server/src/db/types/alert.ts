// Rows of the alerts table: what the app shows in its alert list (and pushes to the phone).
import type { ALERT_KINDS } from '../../config/constants.ts';

/** What raised the alert (config/constants.ts ALERT_KINDS). */
export type AlertKind = (typeof ALERT_KINDS)[number];

/** An alerts row. key stops the same alert being raised twice. */
export type AlertRow = {
  id: number;
  key: string;
  kind: AlertKind;
  title: string;
  body: string;
  /** JSON, e.g. the full weekly digest. */
  data: string | null;
  /** Where tapping it goes in the app. */
  url: string | null;
  read: number;
  created_at: string;
};

/** A new alert: the columns the caller fills in (id, read and created_at are the table's). */
export type NewAlert = Pick<AlertRow, 'key' | 'kind' | 'title' | 'body' | 'data' | 'url'>;

/** An alert a check wants to raise, before it is saved: data is any value (saved as JSON). */
export type AlertCandidate = Pick<NewAlert, 'key' | 'kind' | 'title' | 'body'> & {
  data?: unknown;
  url?: string | null;
};
