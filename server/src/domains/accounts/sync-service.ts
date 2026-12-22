import { localToday, addDays } from '../../utils/dates.ts';
import { decrypt } from '../../utils/crypto.ts';
import { plaidErrorCode, describePlaidError } from '../../clients/plaid/plaid-client.ts';
import { NO_LIABILITIES_ERRORS } from './mortgage-service.ts';
import { IMPORT_MATCH_DAYS } from '../../config/constants.ts';
import type {
  AccountBase,
  InvestmentAccount,
  InvestmentTransaction,
  LiabilitiesGetResponse,
  Security,
  TransactionsSyncResponse,
} from 'plaid/legacy';
import type { IPlaidSync } from '../../clients/plaid/interfaces/plaid-client.ts';
import type { LinkRow } from '../../db/types/link.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { ITaxTagStore } from '../../db/interfaces/tax-tag-store.ts';
import type { IHoldingStore } from '../../db/interfaces/holding-store.ts';
import type { IInvestmentActivityStore } from '../../db/interfaces/investment-activity-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { IMortgageService } from './interfaces/mortgage-service.ts';
import type { IReceiptService } from '../transactions/interfaces/receipt-service.ts';
import type { ISplitService } from '../transactions/interfaces/split-service.ts';
import type { IFundService } from '../funds/interfaces/fund-service.ts';
import type { IRuleService } from '../transactions/interfaces/rule-service.ts';
import type { IHistoryLoadService } from './interfaces/history-load-service.ts';
import type { ISyncService } from './interfaces/sync-service.ts';
import type { AppliedLiabilities } from './types/mortgage.ts';
import type { SyncResult, TransactionChanges } from './types/sync.ts';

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

export function readAccessToken(item: Pick<LinkRow, 'access_token_enc'>, encryptionKey: Buffer): string | null {
  // No token stored: nothing to send to Plaid.
  if (!item.access_token_enc) return null;
  try {
    return decrypt(item.access_token_enc, encryptionKey);
  } catch {
    return null;
  }
}

const DEFAULT_TIMEZONE = 'America/Denver';

export class SyncService implements ISyncService {
  #getPlaidClient: () => IPlaidSync;
  #encryptionKey: Buffer;
  #getTimezone: () => string | undefined;
  #linkStore: ILinkStore;
  #accountStore: IAccountStore;
  #transactionStore: ITransactionStore;
  #taxTagStore: ITaxTagStore;
  #holdingStore: IHoldingStore;
  #investmentActivityStore: IInvestmentActivityStore;
  #mortgageService: IMortgageService;
  #receiptService: IReceiptService;
  #splitService: ISplitService;
  #fundService: IFundService;
  #ruleService: IRuleService;
  #transactionRunner: ITransactionRunner;
  #historyLoadService: IHistoryLoadService;
  // Syncs already running, by connection. There is one SyncService per server (wiring.ts), handed
  // to the routes, linking and the auto-sync timer alike, so they all share this map.
  #inFlight = new Map<string, Promise<SyncResult>>();

  constructor({
    getPlaidClient,
    encryptionKey,
    getTimezone,
    linkStore,
    accountStore,
    transactionStore,
    taxTagStore,
    holdingStore,
    investmentActivityStore,
    mortgageService,
    receiptService,
    splitService,
    fundService,
    ruleService,
    transactionRunner,
    historyLoadService,
  }: {
    /** The client for the Plaid keys in effect now: they can change while the server runs. */
    getPlaidClient: () => IPlaidSync;
    encryptionKey: Buffer;
    /** "Today" for investment activity, in the owner's time zone; America/Denver when not set. */
    getTimezone: () => string | undefined;
    linkStore: ILinkStore;
    accountStore: IAccountStore;
    transactionStore: ITransactionStore;
    taxTagStore: ITaxTagStore;
    holdingStore: IHoldingStore;
    investmentActivityStore: IInvestmentActivityStore;
    mortgageService: IMortgageService;
    receiptService: IReceiptService;
    splitService: ISplitService;
    fundService: IFundService;
    ruleService: IRuleService;
    transactionRunner: ITransactionRunner;
    historyLoadService: IHistoryLoadService;
  }) {
    this.#getPlaidClient = getPlaidClient;
    this.#encryptionKey = encryptionKey;
    this.#getTimezone = getTimezone;
    this.#linkStore = linkStore;
    this.#accountStore = accountStore;
    this.#transactionStore = transactionStore;
    this.#taxTagStore = taxTagStore;
    this.#holdingStore = holdingStore;
    this.#investmentActivityStore = investmentActivityStore;
    this.#mortgageService = mortgageService;
    this.#receiptService = receiptService;
    this.#splitService = splitService;
    this.#fundService = fundService;
    this.#ruleService = ruleService;
    this.#transactionRunner = transactionRunner;
    this.#historyLoadService = historyLoadService;
  }

  // Syncs one connection. A second request for the same connection while one is running (auto-sync,
  // the Sync button, linking) waits for the running one instead of calling Plaid again.
  syncConnection(item: LinkRow): Promise<SyncResult> {
    const running = this.#inFlight;
    const existing = running.get(item.item_id);
    if (existing) return existing;
    const promise = this.#syncConnectionNow(item).finally(() => running.delete(item.item_id));
    running.set(item.item_id, promise);
    return promise;
  }

  async #syncConnectionNow(staleItem: LinkRow): Promise<SyncResult> {
    const timezone = this.#getTimezone() || DEFAULT_TIMEZONE;
    // Read the row again: another sync may have moved the cursor on, or the connection may have been
    // removed, since the caller read it.
    const links = this.#linkStore;
    const item = links.getLinkById(staleItem.item_id);
    if (!item) return { removed: true };
    const accessToken = readAccessToken(item, this.#encryptionKey);
    if (!accessToken) {
      // Record it on this connection and carry on with the others.
      links.setLinkError(item.item_id, UNREADABLE_TOKEN);
      return { error: UNREADABLE_TOKEN };
    }
    try {
      if (item.kind === 'investments') return await this.#syncInvestmentItem(item, accessToken, timezone);
      if (item.kind === 'liabilities') return await this.#syncLiabilitiesItem(item, accessToken);
      return await this.#syncBankItem(item, accessToken);
    } catch (err) {
      const message = describePlaidError(err);
      links.setLinkError(item.item_id, message);
      return { error: message };
    }
  }

  async syncAllConnections(): Promise<Record<string, SyncResult>> {
    // Only connections with a stored token: manual accounts and made-up demo ones have none.
    const items = this.#linkStore.getSyncableLinks();
    const results: Record<string, SyncResult> = {};
    for (const item of items) {
      results[item.institution_name || item.item_id] = await this.syncConnection(item);
    }
    return results;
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
    this.#transactionRunner.runInTransaction(() => {
      this.#upsertAccounts(item.item_id, accounts);
      if (liab) this.#mortgageService.applyLiabilities(liab.liabilities);
      // A posted transaction a file import already added (history imported before Plaid's
      // first sync had all of it): Plaid's copy replaces the imported one.
      for (const t of changes.added) {
        if (!t.pending) this.#transactionStore.deleteImportedTwin(t, IMPORT_MATCH_DAYS);
      }
      this.#upsertTransactions([...changes.added, ...changes.modified]);
      this.#receiptService.carryReceiptsToPosted(changes.added);
      // Your note, name, hidden, category and tax tag follow a pending charge to its posted
      // transaction, before the rules sort what you haven't picked.
      for (const t of changes.added) {
        if (!t.pending_transaction_id || t.pending_transaction_id === t.transaction_id) continue;
        this.#transactionStore.copyDetailsToPosted(t.pending_transaction_id, t.transaction_id);
        this.#taxTagStore.copyTaxTagToPosted(t.pending_transaction_id, t.transaction_id);
      }
      this.#splitService.carryOverSplits(changes.added);
      this.#fundService.carryFundsToPosted(changes.added);
      for (const r of changes.removed) this.#transactionStore.deleteTransaction(r.transaction_id);
      // Plaid always sends a cursor; the store keeps null for none.
      this.#linkStore.setLinkCursor(item.item_id, changes.nextCursor);
      this.#ruleService.categorizeAllTransactions();
      this.#mortgageService.updateManualMortgages();
    });
    if (changes.historyComplete) this.#historyLoadService.finishHistoryLoad(item.item_id);
    return {
      added: changes.added.length,
      modified: changes.modified.length,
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
    return { accounts: accounts.length, liabilities: counts };
  }

  async #syncInvestmentItem(item: LinkRow, accessToken: string, timezone: string): Promise<SyncResult> {
    const inv = await this.#getPlaidClient().holdings(accessToken);
    const securities = new Map<string, Security>(inv.securities.map((s) => [s.security_id, s]));
    const holdings = this.#holdingStore;
    const links = this.#linkStore;
    this.#transactionRunner.runInTransaction(() => {
      this.#upsertAccounts(item.item_id, inv.accounts);
      const accountIds = inv.accounts.map((a) => a.account_id);
      for (const id of accountIds) holdings.deleteHoldingsOfAccount(id);
      for (const h of inv.holdings) {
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
    const activity = await this.#syncInvestmentTransactions(item, accessToken, securities, timezone);
    return { holdings: inv.holdings.length, ...activity };
  }

  // Buys, sells, dividends and deposits. Two years back the first time, then the
  // last 30 days on each sync (Plaid can revise recent entries). Holdings are the
  // important part, so a failure here is noted but doesn't fail the sync.
  async #syncInvestmentTransactions(
    item: LinkRow,
    accessToken: string,
    securities: Map<string, Security>,
    timezone: string,
  ): Promise<SyncResult> {
    const plaid = this.#getPlaidClient();
    const accounts = this.#accountStore;
    const investmentActivity = this.#investmentActivityStore;
    const hasAny = investmentActivity.hasActivityForAccounts(accounts.getAccountIdsForLink(item.item_id));
    // "Today" in the owner's time zone, like the rest of the server.
    const end = localToday(timezone);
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
      return { activity: txns.length };
    } catch (err) {
      return { activity_error: describePlaidError(err) };
    }
  }
}
