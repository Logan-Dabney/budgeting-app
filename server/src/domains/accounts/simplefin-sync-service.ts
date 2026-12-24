// Syncing with SimpleFIN. One request covers every bank in the login: the last 44 days of all
// accounts, asked for again each time, then older history for accounts that are new. SimpleFIN
// turns access off for an app that asks too often, so every request is counted before it is sent.
import {
  PENDING_HOLD_DAYS,
  PENDING_MATCH_DAYS,
  SIMPLEFIN_ACCOUNT_KINDS,
  SIMPLEFIN_AUTO_SYNC_HOURS,
  SIMPLEFIN_BUTTON_SYNC_HOURS,
  SIMPLEFIN_HISTORY_DAYS,
  SIMPLEFIN_MAX_HISTORY_REQUESTS,
  SIMPLEFIN_MAX_REQUESTS,
  SIMPLEFIN_WINDOW_DAYS,
} from '../../config/constants.ts';
import { SimplefinError } from '../../clients/simplefin/simplefin-client.ts';
import { addDays, dayOfBankTime, fromSqliteUtcTime, sqliteUtcTime, utcToday, waitText } from '../../utils/dates.ts';
import { isDebt } from './manual-account-service.ts';
import { guessMerchant } from './simplefin-categories.ts';
import {
  bankKey,
  guessAccountKind,
  keepsTransactions,
  makeSimplefinId,
  matchMovedTransactions,
  matchReplacedCharges,
} from './simplefin-helpers.ts';
import type { ISimplefinClient } from '../../clients/simplefin/interfaces/simplefin-client.ts';
import type {
  SimplefinAccount,
  SimplefinAnswer,
  SimplefinProblem,
  SimplefinQuery,
  SimplefinTransaction,
} from '../../clients/simplefin/types/simplefin-client.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { SimplefinAccountRow } from '../../db/types/simplefin.ts';
import type { ExistingTransaction, SyncedTransaction } from '../../db/types/transaction.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { IReadonlySkippedAccountStore } from '../../db/interfaces/skipped-account-store.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { ISimplefinAccountStore } from '../../db/interfaces/simplefin-account-store.ts';
import type { ISimplefinLinkStore } from '../../db/interfaces/simplefin-link-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { PendingCharge } from '../../db/types/transaction-report.ts';
import type { ISimplefinMovedTransactionStore } from '../../db/interfaces/simplefin-moved-transaction-store.ts';
import type { ISimplefinHeldAccountStore } from '../../db/interfaces/simplefin-held-account-store.ts';
import type { ISimplefinPendingPairStore } from '../../db/interfaces/simplefin-pending-pair-store.ts';
import type { IReadonlyTransactionReport } from '../../db/interfaces/transaction-report.ts';
import type { IPendingChargeService } from '../transactions/interfaces/pending-charge-service.ts';
import type { IRuleService } from '../transactions/interfaces/rule-service.ts';
import type { IMortgageService } from './interfaces/mortgage-service.ts';
import type { ILogService } from '../logging/interfaces/log-service.ts';
import type { ISimplefinSyncService } from './interfaces/simplefin-sync-service.ts';
import type { SyncResult, SyncTrigger } from './types/sync.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';

const MAX_PROBLEMS_SHOWN = 5;
const MIN_HOURS: Record<SyncTrigger, number> = {
  auto: SIMPLEFIN_AUTO_SYNC_HOURS,
  button: SIMPLEFIN_BUTTON_SYNC_HOURS,
  link: 0,
};

// What SimpleFIN says is wrong with this account, or with the bank it is at.
const problemOf = (problems: SimplefinProblem[], a: { conn_id: string; remote_id: string }) =>
  problems.find((p) =>
    p.accountId
      ? p.accountId === a.remote_id && (!p.connId || p.connId === a.conn_id)
      : Boolean(p.connId) && p.connId === a.conn_id,
  );

// Problems with everything at once.
const isGeneral = (p: SimplefinProblem): boolean => !p.connId && !p.accountId;

// Points and miles aren't dollars.
const isMoney = (account: SimplefinAccount): boolean => /^[A-Z]{3}$/.test(account.currency);

/** One sync, and the stored token it began with. */
type RunningSync = { itemId: string; accessUrl: string; token: string };

class LinkReplaced extends Error {}

export class SimplefinSyncService implements ISimplefinSyncService {
  #getSimplefinClient: () => ISimplefinClient;
  #linkStore: ILinkStore;
  #readonlySkippedAccountStore: IReadonlySkippedAccountStore;
  #simplefinLinkStore: ISimplefinLinkStore;
  #simplefinAccountStore: ISimplefinAccountStore;
  #simplefinPendingPairStore: ISimplefinPendingPairStore;
  #simplefinHeldAccountStore: ISimplefinHeldAccountStore;
  #simplefinMovedTransactionStore: ISimplefinMovedTransactionStore;
  #accountStore: IAccountStore;
  #transactionStore: ITransactionStore;
  #readonlyTransactionReport: IReadonlyTransactionReport;
  #pendingChargeService: IPendingChargeService;
  #ruleService: IRuleService;
  #mortgageService: IMortgageService;
  #transactionRunner: ITransactionRunner;
  #logService: ILogService;
  #dateService: IReadonlyDateService;

  constructor({
    getSimplefinClient,
    linkStore,
    readonlySkippedAccountStore,
    simplefinLinkStore,
    simplefinAccountStore,
    simplefinPendingPairStore,
    simplefinHeldAccountStore,
    simplefinMovedTransactionStore,
    accountStore,
    transactionStore,
    readonlyTransactionReport,
    pendingChargeService,
    ruleService,
    mortgageService,
    transactionRunner,
    logService,
    dateService,
  }: {
    getSimplefinClient: () => ISimplefinClient;
    linkStore: ILinkStore;
    readonlySkippedAccountStore: IReadonlySkippedAccountStore;
    simplefinLinkStore: ISimplefinLinkStore;
    simplefinAccountStore: ISimplefinAccountStore;
    simplefinPendingPairStore: ISimplefinPendingPairStore;
    simplefinHeldAccountStore: ISimplefinHeldAccountStore;
    simplefinMovedTransactionStore: ISimplefinMovedTransactionStore;
    accountStore: IAccountStore;
    transactionStore: ITransactionStore;
    readonlyTransactionReport: IReadonlyTransactionReport;
    pendingChargeService: IPendingChargeService;
    ruleService: IRuleService;
    mortgageService: IMortgageService;
    transactionRunner: ITransactionRunner;
    logService: ILogService;
    dateService: IReadonlyDateService;
  }) {
    this.#getSimplefinClient = getSimplefinClient;
    this.#linkStore = linkStore;
    this.#readonlySkippedAccountStore = readonlySkippedAccountStore;
    this.#simplefinLinkStore = simplefinLinkStore;
    this.#simplefinAccountStore = simplefinAccountStore;
    this.#simplefinPendingPairStore = simplefinPendingPairStore;
    this.#simplefinHeldAccountStore = simplefinHeldAccountStore;
    this.#simplefinMovedTransactionStore = simplefinMovedTransactionStore;
    this.#accountStore = accountStore;
    this.#transactionStore = transactionStore;
    this.#readonlyTransactionReport = readonlyTransactionReport;
    this.#pendingChargeService = pendingChargeService;
    this.#ruleService = ruleService;
    this.#mortgageService = mortgageService;
    this.#transactionRunner = transactionRunner;
    this.#logService = logService;
    this.#dateService = dateService;
  }

  async syncSimplefinLink(itemId: string, accessUrl: string, trigger: SyncTrigger): Promise<SyncResult> {
    const skipped = this.#getSkipReason(itemId, trigger);
    if (skipped) return { skipped };
    const token = this.#linkStore.getLinkById(itemId)?.access_token_enc;
    if (!token) return { removed: true };
    // The owner reads the log. Who linked it sees what is wrong with it in Accounts.
    const isPrivate = this.#linkStore.isPrivateLink(itemId);
    const sync: RunningSync = { itemId, accessUrl, token };
    this.#simplefinLinkStore.setSimplefinLastTried(itemId, sqliteUtcTime(this.#dateService.getNow()));
    try {
      const from = addDays(utcToday(this.#dateService.getNow()), 1 - SIMPLEFIN_WINDOW_DAYS);
      const answer = await this.#ask(sync, { from });
      const recent = this.#transactionRunner.runInTransaction(() => {
        this.#checkStillLinked(sync);
        return this.#saveRecent(itemId, answer, from);
      });
      const older = answer.problems.some((p) => p.tooManyRequests) ? { added: 0 } : await this.#fetchHistory(sync);
      const error = [...new Set([recent.error, older.error])].filter(Boolean).join(' ');
      if (older.error && this.#isStillLinked(sync)) this.#linkStore.setLinkError(itemId, error);
      // Not in SimpleFIN's own words, which could name an amount. The connection keeps those.
      if (error && !isPrivate)
        this.#logService.logWarning('SimpleFIN synced with a problem. Settings > Accounts says which.');
      return { added: recent.added + older.added, removed: recent.removed, ...(error ? { error } : {}) };
    } catch (err) {
      if (err instanceof LinkReplaced || !this.#isStillLinked(sync)) return { removed: true };
      const message = err instanceof SimplefinError ? err.message : 'Saving what SimpleFIN sent failed.';
      if (err instanceof SimplefinError) {
        if (!isPrivate) this.#logService.logWarning(`Syncing SimpleFIN failed: ${message}`);
      } else this.#logService.logError('Saving what SimpleFIN sent failed', err);
      this.#linkStore.setLinkError(itemId, message);
      return { error: message };
    }
  }

  // While a request is out the connection can be removed, and another login linked under the same id:
  // the answer belongs to neither then.
  #isStillLinked({ itemId, token }: RunningSync): boolean {
    return this.#linkStore.getLinkById(itemId)?.access_token_enc === token;
  }

  #checkStillLinked(sync: RunningSync): void {
    if (!this.#isStillLinked(sync)) throw new LinkReplaced();
  }

  // Why not to ask SimpleFIN now, or null to go ahead.
  #getSkipReason(itemId: string, trigger: SyncTrigger): string | null {
    const link = this.#simplefinLinkStore.getSimplefinLink(itemId);
    if (!link) return null;
    const today = utcToday(this.#dateService.getNow());
    if (link.paused_on === today || this.#countRequestsToday(itemId) >= SIMPLEFIN_MAX_REQUESTS) {
      return 'SimpleFIN was asked as often as it allows today. It will be asked again tomorrow.';
    }
    if (trigger === 'link' || !link.last_tried_at) return null;
    const secondsAgo = (this.#dateService.getNow().getTime() - fromSqliteUtcTime(link.last_tried_at).getTime()) / 1000;
    const wait = MIN_HOURS[trigger] * 3600 - secondsAgo;
    // A time ahead of the clock (it was set back) doesn't hold syncs up.
    return secondsAgo >= 0 && wait > 0
      ? `SimpleFIN updates about once a day and was just checked. Try again in ${waitText(wait)}.`
      : null;
  }

  #countRequestsToday(itemId: string): number {
    const link = this.#simplefinLinkStore.getSimplefinLink(itemId);
    return link?.requests_on === utcToday(this.#dateService.getNow()) ? link.requests_made : 0;
  }

  // One request, counted before it is sent, so one that fails or a restart counts too.
  async #ask({ itemId, accessUrl }: RunningSync, query: SimplefinQuery): Promise<SimplefinAnswer> {
    const today = utcToday(this.#dateService.getNow());
    this.#simplefinLinkStore.countSimplefinRequest(itemId, today);
    try {
      const answer = await this.#getSimplefinClient().getAccounts(accessUrl, query);
      if (answer.problems.some((p) => p.tooManyRequests)) this.#simplefinLinkStore.pauseSimplefinLink(itemId, today);
      // Not the accounts that went with who kept them private.
      const skipped = this.#readonlySkippedAccountStore.getSkippedAccountIds(itemId);
      return { ...answer, accounts: answer.accounts.filter((a) => !skipped.has(makeSimplefinId(a.connId, a.id))) };
    } catch (err) {
      if (err instanceof SimplefinError && err.tooManyRequests) {
        this.#simplefinLinkStore.pauseSimplefinLink(itemId, today);
      }
      throw err;
    }
  }

  // The last 44 days of every account: balances, transactions and what is wrong with each.
  #saveRecent(
    itemId: string,
    { accounts, problems }: SimplefinAnswer,
    from: string,
  ): { added: number; removed: number; error?: string } {
    const today = utcToday(this.#dateService.getNow());
    const known = new Map(
      this.#simplefinAccountStore.getSimplefinAccounts().map((a) => [makeSimplefinId(a.conn_id, a.remote_id), a]),
    );
    const general = problems.some(isGeneral);
    const held = this.#holdLookalikes(itemId, { accounts, problems }, known);
    const sent = new Set<string>();
    let added = 0;
    let removed = 0;
    for (const account of accounts) {
      if (!isMoney(account)) continue;
      const key = makeSimplefinId(account.connId, account.id);
      if (sent.has(key) || held.has(key)) continue;
      sent.add(key);
      const saved = this.#saveAccount(itemId, account, known.get(key));
      const problem = problemOf(problems, saved.synced);
      const usable = !problem && account.transactions !== null && keepsTransactions(saved.account);
      // With something wrong in general, what was sent is good but may not be all of it.
      const complete = usable && !general;
      const counts = usable
        ? this.#saveRecentTransactions(saved.account, account.transactions ?? [], { complete })
        : { added: 0, removed: 0 };
      added += counts.added;
      removed += counts.removed;
      const { synced_through: through, history_before: before } = saved.synced;
      this.#simplefinAccountStore.updateSimplefinAccount({
        ...saved.synced,
        ...(complete
          ? // Never synced, or not for so long that this request doesn't reach back to then.
            { synced_through: today, history_before: !through || through < from ? from : before }
          : {}),
        last_error: problem?.message ?? null,
        missing_since: null,
        in_last_answer: 1,
      });
    }
    for (const [key, account] of known) {
      if (sent.has(key)) continue;
      const problem = problemOf(problems, account);
      this.#simplefinAccountStore.updateSimplefinAccount({
        ...account,
        last_error: problem?.message ?? null,
        // Gone only when SimpleFIN had nothing to complain about that could explain it.
        missing_since: account.missing_since ?? (problem || general ? null : today),
        in_last_answer: 0,
      });
    }
    this.#ruleService.categorizeAllTransactions();
    this.#mortgageService.updateManualMortgages();
    this.#linkStore.markLinkSynced(itemId);
    const error = this.#describeProblems(problems, accounts);
    if (error) this.#linkStore.setLinkError(itemId, error);
    return { added, removed, ...(error ? { error } : {}) };
  }

  // A bank linked again can send its accounts under new ids. An account not seen before, at a bank
  // where one has stopped coming or fails, waits for the owner to say whether it is the same one: added
  // as another, it would count its balance and transactions twice. It waits even once the other works
  // again, since both may be sent, or isn't sent itself for a while. Returns the keys of those left out.
  #holdLookalikes(
    itemId: string,
    { accounts, problems }: SimplefinAnswer,
    known: Map<string, SimplefinAccountRow>,
  ): Set<string> {
    const store = this.#simplefinHeldAccountStore;
    const before = new Map(store.getHeldAccounts().map((h) => [h.held_id, h]));
    const sent = new Set(accounts.map((a) => makeSimplefinId(a.connId, a.id)));
    // A problem with no bank named can be any bank's.
    const general = problems.some(isGeneral);
    const works = new Set(
      [...known].flatMap(([key, a]) => (sent.has(key) && !general && !problemOf(problems, a) ? [a.account_id] : [])),
    );
    const banksInDoubt = new Set(
      [...known.values()]
        .filter((a) => !works.has(a.account_id))
        .map((a) => bankKey(this.#accountStore.getAccountById(a.account_id)?.institution_name)),
    );
    const held = new Set<string>();
    for (const account of accounts) {
      const key = makeSimplefinId(account.connId, account.id);
      if (known.has(key) || held.has(key) || !isMoney(account)) continue;
      const was = before.get(key);
      const failing = general || problemOf(problems, { conn_id: account.connId, remote_id: account.id });
      const replaced = Boolean(was?.replaced_by && (works.has(was.replaced_by) || failing));
      if (was) store.deleteHeldAccount(key);
      // Said to be another account, or at a bank where all is well: it is added below.
      if (was?.answer === 'new' || !(was || banksInDoubt.has(bankKey(account.bankName)))) continue;
      held.add(key);
      store.insertHeldAccount({
        held_id: key,
        item_id: itemId,
        conn_id: account.connId,
        remote_id: account.id,
        name: account.name,
        institution_name: account.bankName,
        balance: account.balance,
        answer: replaced ? 'replaced' : null,
        replaced_by: was?.replaced_by ?? null,
      });
    }
    return held;
  }

  // "Chase: needs you to sign in again. Ally: ...", each once.
  #describeProblems(problems: SimplefinProblem[], accounts: SimplefinAccount[]): string | null {
    const bankNames = new Map(accounts.map((a) => [a.connId, a.bankName]));
    for (const a of this.#simplefinAccountStore.getSimplefinAccounts()) {
      const bankName = this.#accountStore.getAccountById(a.account_id)?.institution_name;
      if (bankName && !bankNames.has(a.conn_id)) bankNames.set(a.conn_id, bankName);
    }
    const lines = problems.map((p) => {
      const bankName = p.connId ? bankNames.get(p.connId) : undefined;
      return bankName && !p.message.includes(bankName) ? `${bankName}: ${p.message}` : p.message;
    });
    const unique = [...new Set(lines)];
    const more = unique.length - MAX_PROBLEMS_SHOWN;
    return unique.length
      ? [...unique.slice(0, MAX_PROBLEMS_SHOWN), ...(more > 0 ? [`And ${more} more.`] : [])].join(' ')
      : null;
  }

  // The account's name, bank and balance. A new one gets the kind its name suggests; after that the
  // kind is the owner's to change and a sync leaves it alone.
  #saveAccount(
    itemId: string,
    account: SimplefinAccount,
    synced: SimplefinAccountRow | undefined,
  ): { account: AccountRow; synced: SimplefinAccountRow } {
    const accountId = synced?.account_id ?? this.#makeAccountId(account);
    const { type, subtype } =
      this.#accountStore.getAccountById(accountId) ?? SIMPLEFIN_ACCOUNT_KINDS[guessAccountKind(account.name)];
    this.#accountStore.upsertSyncedAccount(itemId, {
      account_id: accountId,
      name: account.name,
      official_name: null,
      mask: null,
      type,
      subtype,
      // SimpleFIN sends what you owe as a negative number; the app keeps it positive.
      balance_current: isDebt({ type }) ? -account.balance || 0 : account.balance,
      balance_available: type === 'depository' ? account.available : null,
      balance_limit: null,
      iso_currency_code: account.currency,
      institution_name: account.bankName,
    });
    if (!synced) {
      this.#simplefinAccountStore.insertSimplefinAccount({
        account_id: accountId,
        conn_id: account.connId,
        remote_id: account.id,
        added_on: utcToday(this.#dateService.getNow()),
      });
    }
    return {
      account: this.#accountStore.getAccountById(accountId)!, // the rows just saved
      synced: this.#simplefinAccountStore.getSimplefinAccountById(accountId)!,
    };
  }

  // One that took new ids leaves its first ones free, and they can come back as another account.
  #makeAccountId({ connId, id }: SimplefinAccount): string {
    const accountId = makeSimplefinId(connId, id);
    return this.#accountStore.getAccountById(accountId)
      ? makeSimplefinId(connId, id, sqliteUtcTime(this.#dateService.getNow()))
      : accountId;
  }

  // Adds or updates one account's transactions. Returns those that were new.
  #saveTransactions(account: AccountRow, transactions: SimplefinTransaction[]): SyncedTransaction[] {
    const store = this.#transactionStore;
    const sent = [...new Map(transactions.map((t) => [t.id, this.#toRow(account, t)])).values()];
    const rows = this.#withKeptIds(account, sent);
    const added = rows.filter((r) => !store.hasTransaction(r.transaction_id));
    for (const row of rows) store.upsertSyncedTransaction(row);
    // A posted transaction a file import already added: SimpleFIN's copy replaces the imported one.
    this.#pendingChargeService.replaceImportedTwins(added.filter((row) => !row.pending));
    return added;
  }

  // An account that got new ids can send its past again under new ids too. Each such transaction keeps
  // the id it has here, so it is updated and not added again.
  #withKeptIds(account: AccountRow, rows: SyncedTransaction[]): SyncedTransaction[] {
    const moved = this.#readonlyTransactionReport.getMovedTransactions(account.account_id);
    if (!moved.length) return rows;
    const sentIds = new Set(rows.map((r) => r.transaction_id));
    const keptIds = new Map(moved.flatMap((m) => (m.new_id ? [[m.new_id, m.transaction_id]] : [])));
    const matches = matchMovedTransactions(
      rows.filter(
        (r) => !r.pending && !keptIds.has(r.transaction_id) && !this.#transactionStore.hasTransaction(r.transaction_id),
      ),
      moved.filter((m) => !sentIds.has(m.transaction_id)),
    );
    for (const m of matches) {
      this.#simplefinMovedTransactionStore.setMovedTransactionNewId(m);
      keptIds.set(m.new_id, m.transaction_id);
    }
    return rows.map((r) => ({ ...r, transaction_id: keptIds.get(r.transaction_id) ?? r.transaction_id }));
  }

  // Saves the recent list, then settles the pending charges that aren't in it any more: what you set
  // on one moves to the charge that took its place, and it goes. `complete` is false when the list
  // may lack some: then only those with a replacement go.
  #saveRecentTransactions(
    account: AccountRow,
    transactions: SimplefinTransaction[],
    { complete }: { complete: boolean },
  ): { added: number; removed: number } {
    const added = this.#saveTransactions(account, transactions);
    const sentIds = new Set(transactions.map((t) => makeSimplefinId(account.account_id, t.id)));
    const addedIds = new Set(added.map((t) => t.transaction_id));
    const pairs = this.#simplefinPendingPairStore.getPendingPairs();
    const postedIds = new Map(pairs.map((p) => [p.pending_id, p.posted_id]));
    const pending = this.#readonlyTransactionReport.getPendingCharges(account.account_id);
    const gone = pending.filter((t) => !sentIds.has(t.transaction_id));
    const waiting = pending.filter((t) => !postedIds.has(t.transaction_id));
    const matches = matchReplacedCharges({
      gone: waiting.filter((t) => !sentIds.has(t.transaction_id)),
      listed: waiting.filter((t) => sentIds.has(t.transaction_id)),
      arrived: added,
      earlier: complete ? this.#getUnpairedPosted(account, waiting, addedIds, new Set(postedIds.values())) : undefined,
    });
    const replaced = matches.filter((m) => !sentIds.has(m.pending_transaction_id));
    // A bank can list both for a while. The posted one is known by when it came in, so the pair is
    // noted now: later, any charge like it would do.
    for (const m of matches) {
      if (!sentIds.has(m.pending_transaction_id)) continue;
      this.#simplefinPendingPairStore.insertPendingPair({
        pending_id: m.pending_transaction_id,
        posted_id: m.transaction_id,
      });
    }
    for (const t of gone) {
      const postedId = postedIds.get(t.transaction_id);
      if (postedId) replaced.push({ transaction_id: postedId, pending_transaction_id: t.transaction_id });
    }
    // Called with none too: it also evens out a split whose charge changed its amount.
    this.#pendingChargeService.movePicksToPosted(replaced);

    const settled = new Set(replaced.map((r) => r.pending_transaction_id));
    const holdFrom = addDays(this.#dateService.getToday(), -PENDING_HOLD_DAYS);
    const removed = gone.filter(
      (t) => settled.has(t.transaction_id) || (complete && !(t.edited && t.date >= holdFrom)),
    );
    this.#pendingChargeService.removeTransactions(removed.map((t) => t.transaction_id));
    return { added: added.length, removed: removed.length };
  }

  // Posted charges from before this list, near the pending ones, that no pending one is known to have become.
  #getUnpairedPosted(
    account: AccountRow,
    pending: PendingCharge[],
    addedIds: Set<string>,
    pairedIds: Set<string>,
  ): (ExistingTransaction & { authorized_date: null; pending: number })[] {
    if (!pending.length) return [];
    const days = pending.map((t) => t.date).sort();
    const pendingIds = new Set(pending.map((t) => t.transaction_id));
    return this.#transactionStore
      .getAccountTransactionsBetween(
        account.account_id,
        addDays(days[0], -PENDING_MATCH_DAYS),
        addDays(days.at(-1)!, PENDING_MATCH_DAYS),
      )
      .filter((t) => ![addedIds, pairedIds, pendingIds].some((ids) => ids.has(t.transaction_id)))
      .map((t) => ({ ...t, authorized_date: null, pending: 0 }));
  }

  #toRow(account: AccountRow, t: SimplefinTransaction): SyncedTransaction {
    const timeZone = this.#dateService.getTimeZone();
    const id = makeSimplefinId(account.account_id, t.id);
    const time = t.postedAt ?? t.madeAt;
    // SimpleFIN counts money coming in as positive; the app counts money going out.
    const amount = -t.amount || 0;
    const guess = guessMerchant(account.type, { description: t.description, payee: t.payee, amount });
    return {
      transaction_id: id,
      account_id: account.account_id,
      // A pending one with no time keeps the day it was first seen.
      date:
        time !== null
          ? dayOfBankTime(time, timeZone)
          : (this.#transactionStore.getTransactionById(id)?.date ?? this.#dateService.getToday()),
      authorized_date: t.madeAt !== null ? dayOfBankTime(t.madeAt, timeZone) : null,
      name: t.description,
      merchant_name: guess.merchantName,
      amount,
      iso_currency_code: account.iso_currency_code,
      pending: t.pending ? 1 : 0,
      plaid_category_primary: guess.primary,
      plaid_category_detailed: guess.detailed,
      // Plaid's own are VERY_HIGH to LOW.
      plaid_category_confidence: guess.primary ? 'WORDS' : null,
    };
  }

  // Older transactions, 44 days at a time, for accounts that still need them, back to two years ago.
  // An empty 44 days doesn't end it: a quiet account can have older ones. Each step is saved, so one
  // that fails is asked for again next time and nothing before it is lost.
  async #fetchHistory(sync: RunningSync): Promise<{ added: number; error?: string }> {
    const oldest = addDays(utcToday(this.#dateService.getNow()), -SIMPLEFIN_HISTORY_DAYS);
    const failed = new Set<string>();
    // Asked for on their own, after a request for several failed.
    const alone = new Set<string>();
    const errors = new Set<string>();
    let added = 0;
    while (this.#countRequestsToday(sync.itemId) < SIMPLEFIN_MAX_HISTORY_REQUESTS) {
      const waiting = this.#simplefinAccountStore
        .getSimplefinAccounts()
        .filter((a) => a.history_before && !a.last_error && !a.missing_since && !failed.has(a.account_id));
      if (!waiting.length) break;
      // Those at the same day go in one request.
      const before = waiting.map((a) => a.history_before!).reduce((a, b) => (a > b ? a : b));
      const from = addDays(before, -SIMPLEFIN_WINDOW_DAYS);
      const sameDay = waiting.filter((a) => a.history_before === before);
      const single = sameDay.find((a) => alone.has(a.account_id));
      const group = single ? [single] : sameDay;
      let answer: SimplefinAnswer;
      try {
        answer = await this.#ask(sync, { from, before, accountIds: [...new Set(group.map((a) => a.remote_id))] });
      } catch (err) {
        if (!(err instanceof SimplefinError)) throw err;
        if (err.tooManyRequests || group.length === 1) errors.add(err.message);
        if (err.tooManyRequests) break;
        // One account can be the reason, and the others shouldn't wait for it.
        for (const a of group) (group.length > 1 ? alone : failed).add(a.account_id);
        continue;
      }
      added += this.#transactionRunner.runInTransaction(() => {
        this.#checkStillLinked(sync);
        const general = answer.problems.some(isGeneral);
        let count = 0;
        for (const { account_id: accountId } of group) {
          // Read again: the owner may have changed its kind while the request was out.
          const synced = this.#simplefinAccountStore.getSimplefinAccountById(accountId);
          const account = this.#accountStore.getAccountById(accountId);
          const sent = answer.accounts.find((a) => a.connId === synced?.conn_id && a.id === synced?.remote_id);
          if (!synced || !account || synced.history_before !== before) {
            failed.add(accountId);
            continue;
          }
          if (!sent?.transactions || general || problemOf(answer.problems, synced)) {
            failed.add(accountId);
            errors.add(
              this.#describeProblems(answer.problems, answer.accounts) ??
                `SimpleFIN didn't send older transactions for ${account.name}.`,
            );
            continue;
          }
          // Pending ones belong to the recent list, which decides when they are gone.
          count += this.#saveTransactions(
            account,
            sent.transactions.filter((t) => !t.pending),
          ).length;
          this.#simplefinAccountStore.updateSimplefinAccount({
            ...synced,
            history_before: from > oldest ? from : null,
          });
        }
        if (count) {
          this.#ruleService.categorizeAllTransactions();
          this.#mortgageService.updateManualMortgages();
        }
        return count;
      });
      if (answer.problems.some((p) => p.tooManyRequests)) break;
    }
    return { added, ...(errors.size ? { error: [...errors].join(' ') } : {}) };
  }
}
