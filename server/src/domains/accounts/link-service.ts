// Linking a bank, brokerage or lender through Plaid, or banks through SimpleFIN, and removing a link.
import { randomUUID } from 'node:crypto';
import { SIMPLEFIN_LINK_ID } from '../../config/constants.ts';
import { HttpError } from '../../utils/http-errors.ts';
import { describePlaidError } from '../../clients/plaid/plaid-client.ts';
import { OTHERS_SIMPLEFIN_PROBLEM, encryptAccessToken, readAccessToken } from './sync-service.ts';
import { MANUAL_ITEM_ID } from './manual-account-service.ts';
import { makeSimplefinId } from './simplefin-helpers.ts';
import type { ISharedCostService } from '../household/interfaces/shared-cost-service.ts';
import type { IPlaidLink } from '../../clients/plaid/interfaces/plaid-client.ts';
import type { ISimplefinClient } from '../../clients/simplefin/interfaces/simplefin-client.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { ISimplefinLinkStore } from '../../db/interfaces/simplefin-link-store.ts';
import type { IReadonlyPersonStore } from '../../db/interfaces/person-store.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IInvestmentActivityStore } from '../../db/interfaces/investment-activity-store.ts';
import type { ISkippedAccountStore } from '../../db/interfaces/skipped-account-store.ts';
import type { IReadonlySimplefinAccountStore } from '../../db/interfaces/simplefin-account-store.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { LinkKind, LinkRow } from '../../db/types/link.ts';
import type { ILogService } from '../logging/interfaces/log-service.ts';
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
  #getSimplefinClient: () => ISimplefinClient;
  #linkStore: ILinkStore;
  #accountStore: IAccountStore;
  #transactionStore: ITransactionStore;
  #investmentActivityStore: IInvestmentActivityStore;
  #skippedAccountStore: ISkippedAccountStore;
  #readonlySimplefinAccountStore: IReadonlySimplefinAccountStore;
  #simplefinLinkStore: ISimplefinLinkStore;
  #readonlyPersonStore: IReadonlyPersonStore;
  #transactionRunner: ITransactionRunner;
  #syncService: ISyncService;
  #historyLoadService: IHistoryLoadService;
  #sharedCostService: ISharedCostService;
  #encryptionKey: Buffer;
  #getRedirectUri: () => string | undefined;
  #logService: ILogService;

  constructor({
    getPlaidClient,
    getSimplefinClient,
    linkStore,
    accountStore,
    transactionStore,
    investmentActivityStore,
    skippedAccountStore,
    readonlySimplefinAccountStore,
    simplefinLinkStore,
    readonlyPersonStore,
    transactionRunner,
    syncService,
    historyLoadService,
    sharedCostService,
    encryptionKey,
    getRedirectUri,
    logService,
  }: {
    /** The client for the Plaid keys in effect now: they can change while the server runs. */
    getPlaidClient: () => IPlaidLink;
    getSimplefinClient: () => ISimplefinClient;
    linkStore: ILinkStore;
    accountStore: IAccountStore;
    transactionStore: ITransactionStore;
    investmentActivityStore: IInvestmentActivityStore;
    skippedAccountStore: ISkippedAccountStore;
    readonlySimplefinAccountStore: IReadonlySimplefinAccountStore;
    simplefinLinkStore: ISimplefinLinkStore;
    readonlyPersonStore: IReadonlyPersonStore;
    transactionRunner: ITransactionRunner;
    syncService: ISyncService;
    historyLoadService: IHistoryLoadService;
    sharedCostService: ISharedCostService;
    encryptionKey: Buffer;
    /** PLAID_REDIRECT_URI, for banks that sign in through their own app. */
    getRedirectUri: () => string | undefined;
    logService: ILogService;
  }) {
    this.#getPlaidClient = getPlaidClient;
    this.#getSimplefinClient = getSimplefinClient;
    this.#linkStore = linkStore;
    this.#accountStore = accountStore;
    this.#transactionStore = transactionStore;
    this.#investmentActivityStore = investmentActivityStore;
    this.#skippedAccountStore = skippedAccountStore;
    this.#readonlySimplefinAccountStore = readonlySimplefinAccountStore;
    this.#simplefinLinkStore = simplefinLinkStore;
    this.#readonlyPersonStore = readonlyPersonStore;
    this.#transactionRunner = transactionRunner;
    this.#syncService = syncService;
    this.#historyLoadService = historyLoadService;
    this.#sharedCostService = sharedCostService;
    this.#encryptionKey = encryptionKey;
    this.#getRedirectUri = getRedirectUri;
    this.#logService = logService;
  }

  getConnections(viewerId: number): Connection[] {
    const sandbox = new Set(
      this.#linkStore
        .getSyncableLinks('plaid')
        .filter((l) => readAccessToken(l, this.#encryptionKey)?.startsWith(SANDBOX_TOKEN))
        .map((l) => l.item_id),
    );
    return this.#linkStore.getBankLinksOldestFirst(viewerId).map((l) => ({
      ...l,
      last_error:
        l.last_error && l.provider === 'simplefin' && l.linked_by !== viewerId
          ? OTHERS_SIMPLEFIN_PROBLEM
          : l.last_error,
      sandbox: sandbox.has(l.item_id),
    }));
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
  async linkConnection({
    publicToken,
    institution,
    kind,
    linkedBy,
    onlyMe = false,
  }: LinkRequest): Promise<LinkedConnection> {
    const links = this.#linkStore;
    const linked = await this.#getPlaidClient().exchangePublicToken(publicToken);
    if (onlyMe && !this.#readonlyPersonStore.getPersonById(linkedBy)) {
      // Removed while the bank answered: nobody is left who may see it.
      await this.#tellPlaid(linked.access_token);
      throw new HttpError(409, 'You don’t use this app any more, so nothing was linked.');
    }
    links.upsertLink({
      item_id: linked.item_id,
      access_token_enc: encryptAccessToken(linked.access_token, 'plaid', this.#encryptionKey),
      institution_id: institution?.institution_id ?? null,
      institution_name: institution?.name ?? null,
      kind: linkKind(kind),
      linked_by: this.#whoLinked(linkedBy),
      new_accounts_private: onlyMe ? 1 : 0,
    });
    const item = links.getLinkById(linked.item_id)!; // the row just upserted
    if (item.kind === 'bank') this.#historyLoadService.startHistoryLoad(item.item_id);
    const sync = await this.#syncService.syncConnection(item, 'link');
    return { item_id: linked.item_id, sync };
  }

  // SimpleFIN: the pasted setup token is swapped for access to every bank in that login, stored
  // encrypted. There is one such connection: a new token takes the old one's place, and the
  // accounts and their history stay.
  async linkSimplefin(setupToken: string, linkedBy: number, onlyMe = false): Promise<LinkedConnection> {
    const accessUrl = await this.#getSimplefinClient().claimAccessUrl(setupToken);
    try {
      this.#transactionRunner.runInTransaction(() => {
        this.#linkStore.upsertLink({
          item_id: SIMPLEFIN_LINK_ID,
          access_token_enc: encryptAccessToken(accessUrl, 'simplefin', this.#encryptionKey),
          institution_id: null,
          institution_name: 'SimpleFIN',
          kind: 'bank',
          provider: 'simplefin',
          linked_by: this.#whoLinked(linkedBy),
          new_accounts_private: onlyMe ? 1 : 0,
        });
        this.#simplefinLinkStore.resetSimplefinLink(SIMPLEFIN_LINK_ID);
      });
    } catch (err) {
      throw new HttpError(
        500,
        "SimpleFIN accepted the token, but the connection couldn't be saved. A token works once, so create a new one and try again.",
        { cause: err },
      );
    }
    const item = this.#linkStore.getLinkById(SIMPLEFIN_LINK_ID)!; // the row just saved
    const sync = await this.#syncService.syncConnection(item, 'link');
    return { item_id: item.item_id, sync };
  }

  // Someone removed while the bank answered: the connection is the owner's, as their others now are.
  #whoLinked(personId: number): number {
    return (this.#readonlyPersonStore.getPersonById(personId) ?? this.#readonlyPersonStore.getOwner()).id;
  }

  // Removes a linked connection and tells Plaid, when it can. Returns null when
  // there is no such connection (accounts you enter yourself aren't one). When Plaid refuses (its
  // keys changed or are missing, say) nothing is removed unless `hereOnly` says to carry on.
  async removeConnection(
    itemId: string,
    personId: number,
    { hereOnly = false }: { hereOnly?: boolean } = {},
  ): Promise<RemovedConnection | null> {
    const item = this.#linkStore.getLinkById(itemId);
    if (!item || item.kind === 'manual') return null;
    // The same whatever is in it, so that nothing says whether some of its accounts are private.
    const linker =
      (item.linked_by !== null && this.#readonlyPersonStore.getPersonById(item.linked_by)) ||
      this.#readonlyPersonStore.getOwner();
    if (linker.id !== personId)
      throw new HttpError(403, `${linker.name} linked this bank, so only ${linker.name} can remove it.`);
    // SimpleFIN has no call to disconnect: the owner removes the app on its site.
    const accessToken = item.provider === 'plaid' ? readAccessToken(item, this.#encryptionKey) : null;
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
        this.#logService.logWarning(`Removed a connection without telling Plaid: ${describePlaidError(err)}`);
      }
    }
    this.#linkStore.deleteLink(item.item_id);
    // Money that paid someone back may have gone with it.
    this.#sharedCostService.fitSharesToCharges();
    this.#historyLoadService.finishHistoryLoad(item.item_id);
    return { removed: item.item_id, plaid_notified: told };
  }

  deletePrivateAccountsOf(personId: number): LinkRow[] {
    // Asked before the accounts go: after that, one with none left isn't private any more.
    const links = this.#linkStore
      .getSyncableLinks()
      .filter((link) => link.linked_by === personId && this.#linkStore.isPrivateLink(link.item_id));
    // What they shared goes with them, but the charges themselves counted for everyone.
    this.#transactionStore.keepTransactionsSharedWith(personId);
    for (const account of this.#accountStore.getPrivateAccountsOf(personId)) {
      const link = this.#linkStore.getLinkById(account.item_id);
      if (link && link.kind !== 'manual') {
        // SimpleFIN's own ids, which stay the same when the app gives an account another one.
        const synced = this.#readonlySimplefinAccountStore.getSimplefinAccountById(account.account_id);
        const id = synced ? makeSimplefinId(synced.conn_id, synced.remote_id) : account.account_id;
        this.#skippedAccountStore.insertSkippedAccount(id, account.item_id);
      }
      this.#keepSharedHistory(account);
      this.#accountStore.deleteAccount(account.account_id);
    }
    for (const link of links) {
      this.#linkStore.deleteLink(link.item_id);
      this.#historyLoadService.finishHistoryLoad(link.item_id);
    }
    this.#sharedCostService.fitSharesToCharges();
    return links;
  }

  // Past months don't change: what everyone saw of a private account moves to an empty one, which the owner can remove.
  #keepSharedHistory(account: AccountRow): void {
    const { account_id: id, added_by: addedBy, type, subtype } = account;
    if (!this.#transactionStore.hasSharedTransactionsOf(id) && !this.#investmentActivityStore.hasSharedActivityOf(id))
      return;
    const person = addedBy === null ? undefined : this.#readonlyPersonStore.getPersonById(addedBy);
    const keptId = `manual-${randomUUID()}`;
    this.#linkStore.insertManualLinkIfMissing(MANUAL_ITEM_ID);
    this.#accountStore.insertManualAccount(keptId, MANUAL_ITEM_ID, {
      name: `${person?.name ?? 'Someone'}’s former account`,
      type,
      subtype,
      balance_current: 0,
      balance_available: null,
      interest_rate: null,
      min_payment: null,
      note: 'What everyone saw of it. The balance is no longer known.',
      added_by: this.#readonlyPersonStore.getOwner().id,
      person_id: null,
      private_from: null,
    });
    this.#transactionStore.moveSharedTransactions(id, keptId);
    this.#investmentActivityStore.moveSharedActivity(id, keptId);
  }

  async endConnections(links: LinkRow[]): Promise<void> {
    for (const link of links) {
      if (link.provider !== 'plaid') continue;
      const accessToken = readAccessToken(link, this.#encryptionKey);
      if (accessToken) await this.#tellPlaid(accessToken);
      else if (link.access_token_enc)
        this.#logService.logWarning('Removed a connection without telling Plaid: its saved access can’t be read');
    }
  }

  // Ends a connection that is gone here either way, so a failure is only logged.
  async #tellPlaid(accessToken: string): Promise<void> {
    try {
      await this.#getPlaidClient().removeItem(accessToken);
    } catch (err) {
      this.#logService.logWarning(`Removed a connection without telling Plaid: ${describePlaidError(err)}`);
    }
  }
}
