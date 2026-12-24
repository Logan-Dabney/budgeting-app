import { addDays } from '../../utils/dates.ts';
import { decrypt, encrypt } from '../../utils/crypto.ts';
import { PlaidError, plaidErrorCode, describePlaidError } from '../../clients/plaid/plaid-client.ts';
import { NO_LIABILITIES_ERRORS } from './mortgage-service.ts';
import type {
  AccountBase,
  InvestmentAccount,
  InvestmentTransaction,
  LiabilitiesGetResponse,
  Security,
  TransactionsSyncResponse,
} from 'plaid/legacy';
import type { IPlaidSync } from '../../clients/plaid/interfaces/plaid-client.ts';
import type { LinkProvider, LinkRow } from '../../db/types/link.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { IReadonlySkippedAccountStore } from '../../db/interfaces/skipped-account-store.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IHoldingStore } from '../../db/interfaces/holding-store.ts';
import type { IInvestmentActivityStore } from '../../db/interfaces/investment-activity-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { IMortgageService } from './interfaces/mortgage-service.ts';
import type { IPendingChargeService } from '../transactions/interfaces/pending-charge-service.ts';
import type { IRuleService } from '../transactions/interfaces/rule-service.ts';
import type { IHistoryLoadService } from './interfaces/history-load-service.ts';
import type { ISimplefinSyncService } from './interfaces/simplefin-sync-service.ts';
import type { ILogService } from '../logging/interfaces/log-service.ts';
import type { ISyncService } from './interfaces/sync-service.ts';
import type { AppliedLiabilities } from './types/mortgage.ts';
import type { SyncResult, SyncTrigger, TransactionChanges } from './types/sync.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';

// Mortgage, card and student loan details, for banks that have them. Most
// checking-only banks don't, and that's not an error. For a bank, a
// liabilities problem never stops its transactions from syncing.
async function fetchLiabilities(
  plaid: IPlaidSync,
  accessToken: string,
  { required = false }: { required?: boolean } = {},
): Promise<LiabilitiesGetResponse | null> {
  try {
    return await plaid.liabilities(accessToken);
  } catch (err) {
    const code = plaidErrorCode(err);
    if (!required || (code !== undefined && NO_LIABILITIES_ERRORS.has(code))) return null;
    throw err;
  }
}

// Fetch every page from /transactions/sync starting at `cursor`. If the data
// changes mid-pagination Plaid asks us to restart from the original cursor.
async function fetchTransactionChanges(
  plaid: IPlaidSync,
  accessToken: string,
  cursor: string | null,
): Promise<TransactionChanges> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const added: TransactionsSyncResponse['added'] = [],
      modified: TransactionsSyncResponse['modified'] = [],
      removed: TransactionsSyncResponse['removed'] = [];
    let next = cursor ?? undefined;
    let accounts: AccountBase[] = [];
    try {
      let page: TransactionsSyncResponse;
      do {
        page = await plaid.transactions(accessToken, { cursor: next, count: 500 });
        added.push(...page.added);
        modified.push(...page.modified);
        removed.push(...page.removed);
        if (page.accounts?.length) accounts = page.accounts;
        next = page.next_cursor;
      } while (page.has_more);
      return {
        added,
        modified,
        removed,
        accounts,
        nextCursor: page.next_cursor,
        historyComplete: page.transactions_update_status === 'HISTORICAL_UPDATE_COMPLETE',
      };
    } catch (err) {
      if (plaidErrorCode(err) === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION') continue;
      throw err;
    }
  }
  throw new Error('Transactions kept changing during sync; try again shortly.');
}

// Shown when a saved connection can't be read, almost always because
// ENCRYPTION_KEY changed since it was linked.
export const UNREADABLE_TOKEN =
  "Can't read this connection: ENCRYPTION_KEY has changed since it was linked. Put the old key back, or remove it and link it again.";
// Removing a SimpleFIN connection takes every bank's history with it, and a new token is enough.
const UNREADABLE_SIMPLEFIN =
  "Can't read the SimpleFIN connection: ENCRYPTION_KEY has changed since it was linked. Put the old key back, or paste a new setup token from SimpleFIN.";

// Its own words can name an account, so only who linked it reads them.
export const OTHERS_SIMPLEFIN_PROBLEM =
  'SimpleFIN has a problem with one of its banks. Whoever linked it can see which, in Settings.';

// SimpleFIN's access is encrypted for SimpleFIN only, so it can't be passed off as a Plaid token.
const tokenContext = (provider: LinkProvider): string | undefined =>
  provider === 'simplefin' ? 'items:simplefin' : undefined;

export const encryptAccessToken = (token: string, provider: LinkProvider, encryptionKey: Buffer): string =>
  encrypt(token, encryptionKey, tokenContext(provider));

export function readAccessToken(
  item: Pick<LinkRow, 'access_token_enc' | 'provider'>,
  encryptionKey: Buffer,
): string | null {
  // No token stored: nothing to send to Plaid.
  if (!item.access_token_enc) return null;
  try {
    return decrypt(item.access_token_enc, encryptionKey, tokenContext(item.provider));
  } catch {
    return null;
  }
}

export class SyncService implements ISyncService {
  #getPlaidClient: () => IPlaidSync;
  #encryptionKey: Buffer;
  #linkStore: ILinkStore;
  #readonlySkippedAccountStore: IReadonlySkippedAccountStore;
  #accountStore: IAccountStore;
  #transactionStore: ITransactionStore;
  #holdingStore: IHoldingStore;
  #investmentActivityStore: IInvestmentActivityStore;
  #mortgageService: IMortgageService;
  #pendingChargeService: IPendingChargeService;
  #ruleService: IRuleService;
  #transactionRunner: ITransactionRunner;
  #historyLoadService: IHistoryLoadService;
  #simplefinSyncService: ISimplefinSyncService;
  #logService: ILogService;
  #dateService: IReadonlyDateService;
  // Syncs already running, by connection. There is one SyncService per server (wiring.ts), handed
  // to the routes, linking and the auto-sync timer alike, so they all share this map.
  #inFlight = new Map<string, Promise<SyncResult>>();

  constructor({
    getPlaidClient,
    encryptionKey,
    linkStore,
    readonlySkippedAccountStore,
    accountStore,
    transactionStore,
    holdingStore,
    investmentActivityStore,
    mortgageService,
    pendingChargeService,
    ruleService,
    transactionRunner,
    historyLoadService,
    simplefinSyncService,
    logService,
    dateService,
  }: {
    /** The client for the Plaid keys in effect now: they can change while the server runs. */
    getPlaidClient: () => IPlaidSync;
    encryptionKey: Buffer;
    linkStore: ILinkStore;
    readonlySkippedAccountStore: IReadonlySkippedAccountStore;
    accountStore: IAccountStore;
    transactionStore: ITransactionStore;
    holdingStore: IHoldingStore;
    investmentActivityStore: IInvestmentActivityStore;
    mortgageService: IMortgageService;
    pendingChargeService: IPendingChargeService;
    ruleService: IRuleService;
    transactionRunner: ITransactionRunner;
    historyLoadService: IHistoryLoadService;
    /** Syncs the connections that go through SimpleFIN. */
    simplefinSyncService: ISimplefinSyncService;
    logService: ILogService;
    dateService: IReadonlyDateService;
  }) {
    this.#getPlaidClient = getPlaidClient;
    this.#encryptionKey = encryptionKey;
    this.#linkStore = linkStore;
    this.#readonlySkippedAccountStore = readonlySkippedAccountStore;
    this.#accountStore = accountStore;
    this.#transactionStore = transactionStore;
    this.#holdingStore = holdingStore;
    this.#investmentActivityStore = investmentActivityStore;
    this.#mortgageService = mortgageService;
    this.#pendingChargeService = pendingChargeService;
    this.#ruleService = ruleService;
    this.#transactionRunner = transactionRunner;
    this.#historyLoadService = historyLoadService;
    this.#simplefinSyncService = simplefinSyncService;
    this.#logService = logService;
    this.#dateService = dateService;
  }

  // Syncs one connection. A second request for the same connection while one is running (auto-sync,
  // the Sync button, linking) waits for the running one instead of calling Plaid again. After linking
  // it runs again once that one is done, since the running one may still use the token before it.
  syncConnection(item: LinkRow, trigger: SyncTrigger): Promise<SyncResult> {
    const running = this.#inFlight;
    const existing = running.get(item.item_id);
    if (existing) return trigger === 'link' ? existing.then(() => this.syncConnection(item, trigger)) : existing;
    const promise = this.#syncConnectionNow(item, trigger).finally(() => running.delete(item.item_id));
    running.set(item.item_id, promise);
    return promise;
  }

  async #syncConnectionNow(staleItem: LinkRow, trigger: SyncTrigger): Promise<SyncResult> {
    // Read the row again: another sync may have moved the cursor on, or the connection may have been
    // removed, since the caller read it.
    const links = this.#linkStore;
    const item = links.getLinkById(staleItem.item_id);
    if (!item) return { removed: true };
    const accessToken = readAccessToken(item, this.#encryptionKey);
    if (!accessToken) {
      // Record it on this connection and carry on with the others.
      const message = item.provider === 'simplefin' ? UNREADABLE_SIMPLEFIN : UNREADABLE_TOKEN;
      links.setLinkError(item.item_id, message);
      this.#logFailure(item, new Error(message));
      return { error: message };
    }
    if (item.provider === 'simplefin') {
      return this.#simplefinSyncService.syncSimplefinLink(item.item_id, accessToken, trigger);
    }
    try {
      if (item.kind === 'investments') return await this.#syncInvestmentItem(item, accessToken);
      if (item.kind === 'liabilities') return await this.#syncLiabilitiesItem(item, accessToken);
      return await this.#syncBankItem(item, accessToken);
    } catch (err) {
      if (!links.getLinkById(item.item_id)) return { removed: true }; // while the bank answered
      const message = describePlaidError(err);
      this.#logFailure(item, err);
      links.setLinkError(item.item_id, message);
      return { error: message };
    }
  }

  // Every sync ends up here (the timer, the Sync button, linking), so a failure is logged once. One
  // Plaid explains needs no stack.
  #logFailure(item: LinkRow, err: unknown, part = ''): void {
    // The owner reads the log and Recent problems. Who linked a private bank sees what is wrong with it in Accounts.
    if (this.#linkStore.isPrivateLink(item.item_id)) return;
    const what = `Syncing ${item.institution_name || 'a connection'}${part}`;
    if (plaidErrorCode(err) === 'ITEM_LOGIN_REQUIRED') {
      this.#logService.logWarning(`${what} failed: the bank needs you to sign in again (ITEM_LOGIN_REQUIRED)`);
    } else if (err instanceof PlaidError) this.#logService.logWarning(`${what} failed: ${err.message}`);
    else this.#logService.logWarning(`${what} failed`, err);
  }

  async syncAllConnections(trigger: SyncTrigger): Promise<Record<string, SyncResult>> {
    // Only connections with a stored token: manual accounts and made-up demo ones have none.
    const items = this.#linkStore.getSyncableLinks();
    const results: Record<string, SyncResult> = {};
    for (const item of items) {
      // These go to the log, which the owner reads. Asked first: the bank can be gone after.
      const isPrivate = this.#linkStore.isPrivateLink(item.item_id);
      const result = await this.syncConnection(item, trigger);
      if (!isPrivate) results[item.institution_name || item.item_id] = result;
    }
    return results;
  }

  async syncAllConnectionsFor(personId: number): Promise<Record<string, SyncResult>> {
    const results: Record<string, SyncResult> = {};
    for (const item of this.#linkStore.getSyncableLinks()) {
      const isPrivate = this.#linkStore.isPrivateLink(item.item_id);
      const result = await this.syncConnection(item, 'button');
      const name = item.institution_name || item.item_id;
      if (item.linked_by === personId) results[name] = result;
      else if (!isPrivate) {
        // Not the counts, which would include a private account's, nor what SimpleFIN says, which can name one.
        results[name] = {
          ...(result.error ? { error: item.provider === 'simplefin' ? OTHERS_SIMPLEFIN_PROBLEM : result.error } : {}),
          ...(result.skipped ? { skipped: result.skipped } : {}),
        };
      }
    }
    return results;
  }

  // Without the accounts that went with who kept them private (skipped_accounts).
  #withoutSkipped<T extends { account_id: string }>(itemId: string, rows: T[]): T[] {
    const skipped = this.#readonlySkippedAccountStore.getSkippedAccountIds(itemId);
    return skipped.size ? rows.filter((row) => !skipped.has(row.account_id)) : rows;
  }

  #upsertAccounts(itemId: string, accounts: (AccountBase | InvestmentAccount)[]): void {
    for (const a of accounts) {
      this.#accountStore.upsertSyncedAccount(itemId, {
        account_id: a.account_id,
        name: a.name,
        official_name: a.official_name ?? null,
        mask: a.mask ?? null,
        type: a.type ?? null,
        subtype: a.subtype ?? null,
        balance_current: a.balances?.current ?? null,
        balance_available: a.balances?.available ?? null,
        balance_limit: a.balances?.limit ?? null,
        iso_currency_code: a.balances?.iso_currency_code ?? null,
      });
    }
  }

  // Plaid's columns only: a category or fund the user picked is never overwritten by a sync.
  #upsertTransactions(txns: TransactionsSyncResponse['added']): void {
    for (const t of txns) {
      const pfc = t.personal_finance_category;
      this.#transactionStore.upsertSyncedTransaction({
        transaction_id: t.transaction_id,
        account_id: t.account_id,
        date: t.date,
        authorized_date: t.authorized_date ?? null,
        name: t.name,
        merchant_name: t.merchant_name ?? null,
        amount: t.amount,
        iso_currency_code: t.iso_currency_code ?? null,
        pending: t.pending ? 1 : 0,
        plaid_category_primary: pfc?.primary ?? null,
        plaid_category_detailed: pfc?.detailed ?? null,
        plaid_category_confidence: pfc?.confidence_level ?? null,
      });
    }
  }

  async #syncBankItem(item: LinkRow, accessToken: string): Promise<SyncResult> {
    const plaid = this.#getPlaidClient();
    const changes = await fetchTransactionChanges(plaid, accessToken, item.cursor);
    // /transactions/sync only returns accounts on some responses; fetch them
    // explicitly so balances are always fresh.
    const accounts = await plaid.balances(accessToken);
    const liab = await fetchLiabilities(plaid, accessToken);
    const added = this.#withoutSkipped(item.item_id, changes.added);
    const modified = this.#withoutSkipped(item.item_id, changes.modified);
    this.#transactionRunner.runInTransaction(() => {
      this.#upsertAccounts(item.item_id, accounts);
      if (liab) this.#mortgageService.applyLiabilities(liab.liabilities);
      this.#upsertTransactions([...added, ...modified]);
      this.#pendingChargeService.movePicksToPosted(added);
      // A posted transaction a file import already added (history imported before Plaid's
      // first sync had all of it): Plaid's copy replaces the imported one.
      this.#pendingChargeService.replaceImportedTwins(added.filter((t) => !t.pending));
      // Not what was kept of a deleted private account, which is in another one now.
      const accountIds = new Set(this.#accountStore.getAccountIdsForLink(item.item_id));
      const removed = changes.removed.map((r) => r.transaction_id);
      this.#pendingChargeService.removeTransactions(
        removed.filter((id) => accountIds.has(this.#transactionStore.getTransactionById(id)?.account_id ?? '')),
      );
      // Plaid always sends a cursor; the store keeps null for none.
      this.#linkStore.setLinkCursor(item.item_id, changes.nextCursor);
      this.#ruleService.categorizeAllTransactions();
      this.#mortgageService.updateManualMortgages();
    });
    if (changes.historyComplete) this.#historyLoadService.finishHistoryLoad(item.item_id);
    return {
      added: added.length,
      modified: modified.length,
      removed: changes.removed.length,
      ...(liab ? { liabilities: true } : {}),
    };
  }

  // Mortgage lenders and loan servicers that only offer balances and loan
  // details (no spending to categorize).
  async #syncLiabilitiesItem(item: LinkRow, accessToken: string): Promise<SyncResult> {
    const plaid = this.#getPlaidClient();
    const liab = await fetchLiabilities(plaid, accessToken, { required: true });
    const accounts = liab?.accounts ?? (await plaid.balances(accessToken));
    let counts: AppliedLiabilities | null = null;
    this.#transactionRunner.runInTransaction(() => {
      this.#upsertAccounts(item.item_id, accounts);
      if (liab) counts = this.#mortgageService.applyLiabilities(liab.liabilities);
      this.#linkStore.markLinkSynced(item.item_id);
    });
    return { accounts: this.#withoutSkipped(item.item_id, accounts).length, liabilities: counts };
  }

  async #syncInvestmentItem(item: LinkRow, accessToken: string): Promise<SyncResult> {
    const inv = await this.#getPlaidClient().holdings(accessToken);
    const securities = new Map<string, Security>(inv.securities.map((s) => [s.security_id, s]));
    const holdings = this.#holdingStore;
    const links = this.#linkStore;
    const held = this.#withoutSkipped(item.item_id, inv.holdings);
    this.#transactionRunner.runInTransaction(() => {
      this.#upsertAccounts(item.item_id, inv.accounts);
      const accountIds = inv.accounts.map((a) => a.account_id);
      for (const id of accountIds) holdings.deleteHoldingsOfAccount(id);
      for (const h of held) {
        const s: Partial<Security> = securities.get(h.security_id) || {};
        holdings.insertHolding({
          account_id: h.account_id,
          security_id: h.security_id,
          ticker: s.ticker_symbol ?? null,
          name: s.name ?? null,
          security_type: s.type ?? null,
          quantity: h.quantity,
          institution_price: h.institution_price,
          institution_value: h.institution_value,
          cost_basis: h.cost_basis ?? null,
          iso_currency_code: h.iso_currency_code ?? null,
        });
      }
      links.markLinkSynced(item.item_id);
    });
    const activity = await this.#syncInvestmentTransactions(item, accessToken, securities);
    return { holdings: held.length, ...activity };
  }

  // Buys, sells, dividends and deposits. Two years back the first time, then the
  // last 30 days on each sync (Plaid can revise recent entries). Holdings are the
  // important part, so a failure here is noted but doesn't fail the sync.
  async #syncInvestmentTransactions(
    item: LinkRow,
    accessToken: string,
    securities: Map<string, Security>,
  ): Promise<SyncResult> {
    const plaid = this.#getPlaidClient();
    const accounts = this.#accountStore;
    const investmentActivity = this.#investmentActivityStore;
    const hasAny = investmentActivity.hasActivityForAccounts(accounts.getAccountIdsForLink(item.item_id));
    const end = this.#dateService.getToday();
    const start = addDays(end, -(hasAny ? 30 : 730));
    try {
      const txns: InvestmentTransaction[] = [];
      // Keyed by string | null: an activity line with no security finds none.
      const known = new Map<string | null, Security>(securities);
      let total = Infinity;
      while (txns.length < total) {
        const page = await plaid.investmentTransactions(accessToken, {
          start,
          end,
          count: 500,
          offset: txns.length,
        });
        for (const s of page.securities ?? []) known.set(s.security_id, s);
        txns.push(...page.investment_transactions);
        total = page.total_investment_transactions ?? txns.length;
        if (!page.investment_transactions.length) break;
      }
      const accountIds = new Set(accounts.getAccountIdsForLink(item.item_id));
      this.#transactionRunner.runInTransaction(() => {
        for (const t of txns) {
          if (!accountIds.has(t.account_id)) continue;
          const s: Partial<Security> = known.get(t.security_id) || {};
          // The table needs both, so a line without them fails the whole save, as it always has.
          if (t.name === null || t.amount === null) {
            throw new Error(`Investment transaction ${t.investment_transaction_id} has no name or amount`);
          }
          investmentActivity.upsertInvestmentActivity({
            investment_transaction_id: t.investment_transaction_id,
            account_id: t.account_id,
            security_id: t.security_id ?? null,
            ticker: s.ticker_symbol ?? null,
            date: t.date,
            name: t.name,
            type: t.type ?? null,
            subtype: t.subtype ?? null,
            quantity: t.quantity ?? null,
            price: t.price ?? null,
            amount: t.amount,
            fees: t.fees ?? null,
            iso_currency_code: t.iso_currency_code ?? null,
          });
        }
      });
      return { activity: txns.filter((t) => accountIds.has(t.account_id)).length };
    } catch (err) {
      this.#logFailure(item, err, "'s investment activity");
      return { activity_error: describePlaidError(err) };
    }
  }
}
