// Linking a bank, brokerage or lender through Plaid, and removing a link. LinkService
// (../link-service.ts) fills these.
import type { Connection, LinkRequest, LinkedConnection, RemovedConnection } from '../types/link.ts';

export interface ILinkService {
  /** The connections made through Plaid, oldest first. No tokens. */
  getConnections(): Connection[];
  /** Step 1: a link token for Plaid Link. `kind` is bank, investments or liabilities (bank otherwise). */
  createLinkToken(kind: unknown): Promise<{ link_token: string; expiration: string }>;
  /** Step 2: swaps the public token for an access token, stores it encrypted and syncs right away. */
  linkConnection(link: LinkRequest): Promise<LinkedConnection>;
  /**
   * Removes a linked connection and tells Plaid when it can; null when there is no such
   * connection. If Plaid can't be told it throws and removes nothing, unless `hereOnly` is set.
   */
  removeConnection(itemId: string, options?: { hereOnly?: boolean }): Promise<RemovedConnection | null>;
}
