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
  /** Who it is for; null = everyone. */
  person_id: number | null;
};

/** Whose inbox: someone sees the alerts for everyone and their own, without the kinds hidden from them. */
export type AlertReader = { personId: number; hiddenKinds: readonly AlertKind[] };

/** A new alert: the columns the caller fills in (id, read and created_at are the table's). */
export type NewAlert = Pick<AlertRow, 'key' | 'kind' | 'title' | 'body' | 'data' | 'url'> & {
  /** Who it is for; everyone when left out. */
  person_id?: number | null;
};
