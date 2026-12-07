// The items table: your connections to banks through Plaid, and the one that
// holds the accounts you enter yourself. Callers: domains/accounts/link-service.ts,
// domains/accounts/sync-service.ts, domains/accounts/manual-account-service.ts, api/accounts.ts, the
// sample data and its first-start check in index.ts.
//
// Plaid access tokens: this store saves and returns access_token_enc as it is
// given. Encrypting and decrypting stay with the callers (link.ts, sync.ts),
// which hold the key.
import type { LinkRow, LinkSummary, NewLink } from '../types/link.ts';

export interface IReadonlyLinkStore {
  /** The whole row, encrypted access token included. */
  getLinkById(itemId: string): LinkRow | undefined;
  /** Whether there is any connection at all, the manual one included. */
  hasAnyLink(): boolean;
  /** Whether any connection's id starts with prefix. */
  hasLinkWithIdPrefix(prefix: string): boolean;
  /** Connections made through Plaid (not the manual one), oldest first. No tokens. */
  getPlaidLinksOldestFirst(): LinkSummary[];
  /** Connections to sync: those with a stored token, so never the manual one. */
  getSyncableLinks(): LinkRow[];
}

export interface ILinkStore extends IReadonlyLinkStore {
  /** A new connection; linking the same one again replaces its token only. */
  upsertLink(link: NewLink): void;
  /** Makes the connection manual accounts live under, if it isn't there. */
  insertManualLinkIfMissing(itemId: string): void;
  /** Also marks the connection synced now, with no error. */
  setLinkCursor(itemId: string, cursor: string | null): void;
  /** Synced now, with no error. */
  markLinkSynced(itemId: string): void;
  setLinkError(itemId: string, message: string): void;
  /** Its accounts and everything under them go with it (foreign keys). */
  deleteLink(itemId: string): void;
  /**
   * Removes every connection whose id starts with prefix, and everything under them (foreign
   * keys). Refuses an empty prefix, which would remove every account and transaction.
   * Returns how many connections went.
   */
  deleteLinksByIdPrefix(prefix: string): number;
}
