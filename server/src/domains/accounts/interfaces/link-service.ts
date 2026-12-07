// Linking a bank, brokerage or lender through Plaid, and removing a link. LinkService
// (../link-service.ts) fills these.
import type { SyncResult } from './sync-service.ts';

/** The new connection and its first sync. */
export type LinkedConnection = { item_id: string; sync: SyncResult };

/** The connection removed, and whether Plaid was told. */
export type RemovedConnection = { removed: string; plaid_notified: boolean };

export interface ILinkService {
  /** Step 1: a link token for Plaid Link. `kind` is bank, investments or liabilities (bank otherwise). */
  createLinkToken(kind: unknown): Promise<{ link_token: string; expiration: string }>;
  /** Step 2: swaps the public token for an access token, stores it encrypted and syncs right away. */
  linkConnection(link: {
    publicToken: string;
    institution?: { institution_id?: string; name?: string };
    kind?: unknown;
  }): Promise<LinkedConnection>;
  /** Removes a linked connection and tells Plaid when it can; null when there is no such connection. */
  removeConnection(itemId: string): Promise<RemovedConnection | null>;
}
