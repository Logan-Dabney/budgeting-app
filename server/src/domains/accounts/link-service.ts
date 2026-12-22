// Linking a bank, brokerage or lender through Plaid, and removing a link.
import { encrypt } from '../../utils/crypto.ts';
import { describePlaidError } from '../../clients/plaid/plaid-client.ts';
import { readAccessToken } from './sync-service.ts';
import type { IPlaidLink } from '../../clients/plaid/interfaces/plaid-client.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { LinkKind } from '../../db/types/link.ts';
import type { ISyncService } from './interfaces/sync-service.ts';
import type { IHistoryLoadService } from './interfaces/history-load-service.ts';
import type { ILinkService } from './interfaces/link-service.ts';
import type { Connection, LinkRequest, LinkedConnection, RemovedConnection } from './types/link.ts';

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

// Plaid's access tokens name the environment they are for.
const SANDBOX_TOKEN = 'access-sandbox-';

export class LinkService implements ILinkService {
  #getPlaidClient: () => IPlaidLink;
  #linkStore: ILinkStore;
  #syncService: ISyncService;
  #historyLoadService: IHistoryLoadService;
  #encryptionKey: Buffer;
  #getRedirectUri: () => string | undefined;

  constructor({
    getPlaidClient,
    linkStore,
    syncService,
    historyLoadService,
    encryptionKey,
    getRedirectUri,
  }: {
    /** The client for the Plaid keys in effect now: they can change while the server runs. */
    getPlaidClient: () => IPlaidLink;
    linkStore: ILinkStore;
    syncService: ISyncService;
    historyLoadService: IHistoryLoadService;
    encryptionKey: Buffer;
    /** PLAID_REDIRECT_URI, for banks that sign in through their own app. */
    getRedirectUri: () => string | undefined;
  }) {
    this.#getPlaidClient = getPlaidClient;
    this.#linkStore = linkStore;
    this.#syncService = syncService;
    this.#historyLoadService = historyLoadService;
    this.#encryptionKey = encryptionKey;
    this.#getRedirectUri = getRedirectUri;
  }

  getConnections(): Connection[] {
    const sandbox = new Set(
      this.#linkStore
        .getSyncableLinks()
        .filter((l) => readAccessToken(l, this.#encryptionKey)?.startsWith(SANDBOX_TOKEN))
        .map((l) => l.item_id),
    );
    return this.#linkStore.getPlaidLinksOldestFirst().map((l) => ({ ...l, sandbox: sandbox.has(l.item_id) }));
  }

  // Step 1 of linking: a link token the app opens Plaid Link with. Banks send
  // two years of transactions on the first sync.
  createLinkToken(kind: unknown): Promise<{ link_token: string; expiration: string }> {
    const redirectUri = this.#getRedirectUri();
    const k = linkKind(kind);
    return this.#getPlaidClient().createLinkToken({
      ...LINK_PRODUCTS[k],
      ...(k === 'bank' ? { days_requested: 730 } : {}),
      ...(redirectUri ? { redirect_uri: redirectUri } : {}),
    });
  }

  // Step 2 of linking: Plaid Link hands back a public token, which is swapped
  // for a long-lived access token, stored encrypted, and synced right away. A bank keeps syncing
  // until its older transactions are in (history-load-service.ts), also when this first sync fails.
  async linkConnection({ publicToken, institution, kind }: LinkRequest): Promise<LinkedConnection> {
    const links = this.#linkStore;
    const linked = await this.#getPlaidClient().exchangePublicToken(publicToken);
    links.upsertLink({
      item_id: linked.item_id,
      access_token_enc: encrypt(linked.access_token, this.#encryptionKey),
      institution_id: institution?.institution_id ?? null,
      institution_name: institution?.name ?? null,
      kind: linkKind(kind),
    });
    const item = links.getLinkById(linked.item_id)!; // the row just upserted
    if (item.kind === 'bank') this.#historyLoadService.startHistoryLoad(item.item_id);
    const sync = await this.#syncService.syncConnection(item);
    return { item_id: linked.item_id, sync };
  }

  // Removes a linked connection and tells Plaid, when it can. Returns null when
  // there is no such connection (accounts you enter yourself aren't one). When Plaid refuses (its
  // keys changed or are missing, say) nothing is removed unless `hereOnly` says to carry on.
  async removeConnection(
    itemId: string,
    { hereOnly = false }: { hereOnly?: boolean } = {},
  ): Promise<RemovedConnection | null> {
    const item = this.#linkStore.getLinkById(itemId);
    if (!item || item.kind === 'manual') return null;
    const accessToken = readAccessToken(item, this.#encryptionKey);
    // A connection saved under an old ENCRYPTION_KEY can't be read, so Plaid can't
    // be told. Remove it here anyway so it can be linked again; it can be
    // disconnected at Plaid through my.plaid.com.
    // A connection with no token (made up by demo mode) was never at Plaid.
    let told = false;
    if (accessToken) {
      try {
        await this.#getPlaidClient().removeItem(accessToken);
        told = true;
      } catch (err) {
        if (!hereOnly) throw err;
        console.error('Removed a connection without telling Plaid:', describePlaidError(err));
      }
    }
    this.#linkStore.deleteLink(item.item_id);
    this.#historyLoadService.finishHistoryLoad(item.item_id);
    return { removed: item.item_id, plaid_notified: told };
  }
}
