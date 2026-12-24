// Linking a bank, brokerage or lender through Plaid or SimpleFIN, and removing a link. LinkService
// (../link-service.ts) fills these.
import type { Connection, LinkRequest, LinkedConnection, RemovedConnection } from '../types/link.ts';

export interface ILinkService {
  /** The connections to banks, through Plaid or SimpleFIN, oldest first. No tokens. */
  getConnections(): Connection[];
  /** Step 1: a link token for Plaid Link. `kind` is bank, investments or liabilities (bank otherwise). */
  createLinkToken(kind: unknown): Promise<{ link_token: string; expiration: string }>;
  /** Step 2: swaps the public token for an access token, stores it encrypted and syncs right away. */
  linkConnection(link: LinkRequest): Promise<LinkedConnection>;
  /**
   * A link token to sign in again to a bank linked through Plaid whose sign-in expired. Throws 404
   * when there is no such connection.
   */
  createRepairToken(itemId: string): Promise<{ link_token: string; expiration: string }>;
  /**
   * After signing in again: syncs the connection from where it left off, so its accounts and
   * transactions stay. Throws 404 when there is no such connection.
   */
  syncRepairedConnection(itemId: string): Promise<LinkedConnection>;
  /**
   * Links every bank in a SimpleFIN login with the setup token it gives, and syncs right away. A
   * new token replaces the one before it and keeps the accounts.
   */
  linkSimplefin(setupToken: string): Promise<LinkedConnection>;
  /**
   * Removes a linked connection and tells Plaid when it can; null when there is no such
   * connection. If Plaid can't be told it throws and removes nothing, unless `hereOnly` is set.
   */
  removeConnection(itemId: string, options?: { hereOnly?: boolean }): Promise<RemovedConnection | null>;
}
