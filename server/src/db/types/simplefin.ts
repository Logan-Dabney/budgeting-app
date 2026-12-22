// Rows of the simplefin_links and simplefin_accounts tables.

/** A simplefin_links row: what was asked of SimpleFIN today. Days and times are UTC. */
export type SimplefinLinkRow = {
  item_id: string;
  last_tried_at: string | null;
  requests_on: string | null;
  requests_made: number;
  paused_on: string | null;
};

/** A simplefin_accounts row: how far one account is synced. */
export type SimplefinAccountRow = {
  account_id: string;
  conn_id: string;
  remote_id: string;
  /** The day it was first seen (UTC). */
  added_on: string;
  /** The last day its transactions came in without an error; null until they have. */
  synced_through: string | null;
  /** Older transactions are still to be fetched from before this day; null when there are none to fetch. */
  history_before: string | null;
  last_error: string | null;
  missing_since: string | null;
  /** The day the owner said it came back under new ids; null if it never did. */
  rejoined_on: string | null;
};

export type NewSimplefinAccount = Pick<SimplefinAccountRow, 'account_id' | 'conn_id' | 'remote_id' | 'added_on'>;

/** What a sync changes. */
export type SimplefinAccountPosition = Omit<SimplefinAccountRow, 'conn_id' | 'remote_id' | 'added_on' | 'rejoined_on'>;

/** An account that came back: SimpleFIN's new ids for it, and the day. */
export type RejoinedSimplefinAccount = Pick<SimplefinAccountRow, 'account_id' | 'conn_id' | 'remote_id'> & {
  rejoined_on: string;
};
