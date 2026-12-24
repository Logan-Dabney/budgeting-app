// Linking a bank, brokerage or lender through Plaid or SimpleFIN, and removing a link. LinkService
// (../link-service.ts) fills these.
import type { LinkRow } from '../../../db/types/link.ts';
import type { Connection, LinkRequest, LinkedConnection, RemovedConnection } from '../types/link.ts';

export interface ILinkService {
  /** The connections this person sees, through Plaid or SimpleFIN, oldest first. No tokens. */
  getConnections(viewerId: number): Connection[];
  /** Step 1: a link token for Plaid Link. `kind` is bank, investments or liabilities (bank otherwise). */
  createLinkToken(kind: unknown): Promise<{ link_token: string; expiration: string }>;
  /** Step 2: swaps the public token for an access token, stores it encrypted and syncs right away. */
  linkConnection(link: LinkRequest): Promise<LinkedConnection>;
  /**
   * Links every bank in a SimpleFIN login with the setup token it gives, and syncs right away. A
   * new token replaces the one before it and keeps the accounts, and who linked it first (`linkedBy` is who links it now).
   * `onlyMe`: only they see its accounts; it changes nothing for one linked again.
   */
  linkSimplefin(setupToken: string, linkedBy: number, onlyMe?: boolean): Promise<LinkedConnection>;
  /**
   * Removes a connection this person linked (403 for anyone else's) and tells Plaid when it can; null when there is no such
   * connection. If Plaid can't be told it throws and removes nothing, unless `hereOnly` is set.
   */
  removeConnection(
    itemId: string,
    personId: number,
    options?: { hereOnly?: boolean },
  ): Promise<RemovedConnection | null>;
  /**
   * Deletes the accounts only this person sees, with their history, and the banks that held nothing else; a
   * sync of a bank that stays leaves them out from then on. What everyone saw of one stays, in an empty account of
   * its own ("Sam's former account"), and so does a charge this person was in on from someone else's private account. Inside the caller's transaction. Returns the
   * connections that went, for endConnections once that is saved.
   */
  deletePrivateAccountsOf(personId: number): LinkRow[];
  /** Tells Plaid about connections already deleted here. One it can't be told of is only logged. */
  endConnections(links: LinkRow[]): Promise<void>;
}
