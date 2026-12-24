// Rows of the items table: your connections to banks through Plaid or SimpleFIN, and the
// one connection that holds the accounts you enter yourself.

/** The service a connection goes through. Says nothing about the 'manual' one. */
export type LinkProvider = 'plaid' | 'simplefin';

/** 'manual' holds the accounts you enter yourself (one connection for all of them). */
export type LinkKind = 'bank' | 'investments' | 'liabilities' | 'manual';

/** An items row: one connection to a bank through Plaid, to every bank in a SimpleFIN login, or the manual one. */
export type LinkRow = {
  item_id: string;
  /** Plaid's access token or SimpleFIN's access address, encrypted (utils/crypto.ts). '' for a connection with no token (manual accounts): never synced, never sent to Plaid. */
  access_token_enc: string;
  institution_id: string | null;
  institution_name: string | null;
  kind: LinkKind;
  /** Where /transactions/sync left off. */
  cursor: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
  provider: LinkProvider;
  /** Who linked it; null for the manual one and the sample data. */
  linked_by: number | null;
  /** 1: only linked_by sees the accounts it adds. */
  new_accounts_private: 0 | 1;
};

/** A connection as the Accounts screen lists it: never the token or the cursor. */
export type LinkSummary = Pick<
  LinkRow,
  'item_id' | 'institution_name' | 'kind' | 'last_synced_at' | 'last_error' | 'created_at' | 'provider' | 'linked_by'
>;

/** What linking a connection saves. access_token_enc is already encrypted ('' for none). */
export type NewLink = Pick<
  LinkRow,
  'item_id' | 'access_token_enc' | 'institution_id' | 'institution_name' | 'kind' | 'linked_by'
> & {
  /** Plaid when left out. */
  provider?: LinkProvider;
  /** Everyone sees its accounts when left out. */
  new_accounts_private?: 0 | 1;
};
