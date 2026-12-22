// The simplefin_links table: when SimpleFIN was last asked, and how often today. Callers:
// domains/accounts/simplefin-sync-service.ts and link-service.ts.
import type { SimplefinLinkRow } from '../types/simplefin.ts';

export interface ISimplefinLinkStore {
  getSimplefinLink(itemId: string): SimplefinLinkRow | undefined;
  /** A new token may be used right away, but today's count and pause stay. Makes the row if it isn't there. */
  resetSimplefinLink(itemId: string): void;
  /** A sync starts now (`at` is UTC, as SQLite writes times). */
  setSimplefinLastTried(itemId: string, at: string): void;
  /** One more request on this UTC day; the count starts again on a new day. */
  countSimplefinRequest(itemId: string, day: string): void;
  /** SimpleFIN warned about too many requests: no more on this UTC day. */
  pauseSimplefinLink(itemId: string, day: string): void;
}
