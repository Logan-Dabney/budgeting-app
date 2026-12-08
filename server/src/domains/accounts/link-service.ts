// Linking a bank, brokerage or lender through Plaid, and removing a link.
import { encrypt } from '../../utils/crypto.ts';
import { readAccessToken } from './sync-service.ts';
import type { IPlaidLink } from '../../clients/plaid/interfaces/plaid-client.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { LinkKind } from '../../db/types/link.ts';
import type { ISyncService } from './interfaces/sync-service.ts';
import type { ILinkService } from './interfaces/link-service.ts';
import type { LinkRequest, LinkedConnection, RemovedConnection } from './types/link.ts';

/** The kinds of connection made through Plaid; 'manual' holds the accounts you enter yourself. */
type PlaidLinkKind = Exclude<LinkKind, 'manual'>;

const LINK_PRODUCTS: Record<PlaidLinkKind, { products: string[]; optional_products?: string[] }> = {
  // Liabilities is optional: banks that hold your mortgage, card or student
  // loan send its rate, payment and due date; others link just the same.
  bank: { products: ['transactions'], optional_products: ['liabilities'] },
  // Brokerages like Robinhood: holdings and balances rather than spending.
  investments: { products: ['investments'] },
  // Mortgage lenders and loan servicers, which often have no transactions.
  liabilities: { products: ['liabilities'] },
};
const isPlaidLinkKind = (k: unknown): k is PlaidLinkKind => typeof k === 'string' && Object.hasOwn(LINK_PRODUCTS, k);
const linkKind = (k: unknown): PlaidLinkKind => (isPlaidLinkKind(k) ? k : 'bank');

export class LinkService implements ILinkService {
  #plaidClient: IPlaidLink;
  #linkStore: ILinkStore;
  #syncService: ISyncService;
  #encryptionKey: Buffer;
  #redirectUri: string | undefined;

  constructor({
    plaidClient,
    linkStore,
    syncService,
    encryptionKey,
    redirectUri,
  }: {
    plaidClient: IPlaidLink;
    linkStore: ILinkStore;
    syncService: ISyncService;
    encryptionKey: Buffer;
    /** PLAID_REDIRECT_URI, for banks that sign in through their own app. */
    redirectUri?: string;
  }) {
    this.#plaidClient = plaidClient;
    this.#linkStore = linkStore;
    this.#syncService = syncService;
    this.#encryptionKey = encryptionKey;
    this.#redirectUri = redirectUri;
  }

  // Step 1 of linking: a link token the app opens Plaid Link with. Banks send
  // two years of transactions on the first sync.
  createLinkToken(kind: unknown): Promise<{ link_token: string; expiration: string }> {
    const redirectUri = this.#redirectUri;
    const k = linkKind(kind);
    return this.#plaidClient.createLinkToken({
      ...LINK_PRODUCTS[k],
      ...(k === 'bank' ? { days_requested: 730 } : {}),
      ...(redirectUri ? { redirect_uri: redirectUri } : {}),
    });
  }

  // Step 2 of linking: Plaid Link hands back a public token, which is swapped
  // for a long-lived access token, stored encrypted, and synced right away.
  async linkConnection({ publicToken, institution, kind }: LinkRequest): Promise<LinkedConnection> {
    const links = this.#linkStore;
    const linked = await this.#plaidClient.exchangePublicToken(publicToken);
    links.upsertLink({
      item_id: linked.item_id,
      access_token_enc: encrypt(linked.access_token, this.#encryptionKey),
      institution_id: institution?.institution_id ?? null,
      institution_name: institution?.name ?? null,
      kind: linkKind(kind),
    });
    const item = links.getLinkById(linked.item_id)!; // the row just upserted
    const sync = await this.#syncService.syncConnection(item);
    return { item_id: linked.item_id, sync };
  }

  // Removes a linked connection and tells Plaid, when it can. Returns null when
  // there is no such connection (accounts you enter yourself aren't one).
  async removeConnection(itemId: string): Promise<RemovedConnection | null> {
    const item = this.#linkStore.getLinkById(itemId);
    if (!item || item.kind === 'manual') return null;
    const accessToken = readAccessToken(item, this.#encryptionKey);
    // A connection saved under an old ENCRYPTION_KEY can't be read, so Plaid can't
    // be told. Remove it here anyway so it can be linked again; it can be
    // disconnected at Plaid through my.plaid.com.
    // A connection with no token (made up by demo mode) was never at Plaid.
    const atPlaid = Boolean(accessToken);
    if (accessToken) await this.#plaidClient.removeItem(accessToken);
    this.#linkStore.deleteLink(item.item_id);
    return { removed: item.item_id, plaid_notified: atPlaid };
  }
}
