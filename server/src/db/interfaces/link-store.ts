// The items table: your connections to banks through Plaid or SimpleFIN, and the one that
// holds the accounts you enter yourself. Callers: domains/accounts/link-service.ts,
// domains/accounts/sync-service.ts, domains/accounts/manual-account-service.ts, api/accounts.ts, the
// sample data and its first-start check in index.ts.
//
// Access tokens: this store saves and returns access_token_enc as it is
// given. Encrypting and decrypting stay with the callers (link.ts, sync.ts),
// which hold the key.
import type { LinkProvider, LinkRow, LinkSummary, NewLink } from '../types/link.ts';

export interface IReadonlyLinkStore {
  /** The whole row, encrypted access token included. */
  getLinkById(itemId: string): LinkRow | undefined;
  /** Whether there is any connection at all, the manual one included. */
  hasAnyLink(): boolean;
  /** Whether any connection's id starts with prefix. */
  hasLinkWithIdPrefix(prefix: string): boolean;
  /** Connections to banks (not the manual one) that this person sees, oldest first. No tokens. */
  getBankLinksOldestFirst(viewerId: number): LinkSummary[];
  /** Whether only who linked it sees it: all its accounts are private, or it has none yet and they will be. */
  isPrivateLink(itemId: string): boolean;
  /** Connections to sync, all or one service's: those with a stored token, so never the manual one. */
  getSyncableLinks(provider?: LinkProvider): LinkRow[];
}

export interface ILinkStore extends IReadonlyLinkStore {
  /** A new connection; linking the same one again replaces its token and clears its error, and leaves who linked it. */
  upsertLink(link: NewLink): void;
  /** Makes the connection manual accounts live under, if it isn't there. */
  insertManualLinkIfMissing(itemId: string): void;
  /** Also marks the connection synced now, with no error. */
  setLinkCursor(itemId: string, cursor: string | null): void;
  /** Synced now, with no error. */
  markLinkSynced(itemId: string): void;
  setLinkError(itemId: string, message: string): void;
  /** After an account of it was made private or shared: the ones it adds later go the way all of them are. */
  matchNewAccountsToOld(itemId: string): void;
  /** The ones `from` linked count as linked by `to`, for when `from` is removed, and what they add is everyone's. */
  reassignLinks(from: number, to: number): void;
  /** Its accounts and everything under them go with it (foreign keys). */
  deleteLink(itemId: string): void;
  /**
   * Removes every connection whose id starts with prefix, and everything under them (foreign
   * keys). Refuses an empty prefix, which would remove every account and transaction.
   * Returns how many connections went.
   */
  deleteLinksByIdPrefix(prefix: string): number;
}
