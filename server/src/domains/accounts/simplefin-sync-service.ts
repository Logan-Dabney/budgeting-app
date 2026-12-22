// Syncing with SimpleFIN. One request covers every bank in the login: the last 90 days of all
// accounts, asked for again each time, then older history for accounts that are new. SimpleFIN
// turns access off for an app that asks too often, so every request is counted before it is sent.
import { createHash } from 'node:crypto';
import {
  IMPORT_MATCH_DAYS,
  SIMPLEFIN_ACCOUNT_KINDS,
  SIMPLEFIN_AUTO_SYNC_HOURS,
  SIMPLEFIN_BUTTON_SYNC_HOURS,
  SIMPLEFIN_HISTORY_DAYS,
  SIMPLEFIN_MAX_HISTORY_REQUESTS,
  SIMPLEFIN_MAX_REQUESTS,
  SIMPLEFIN_WINDOW_DAYS,
} from '../../config/constants.ts';
import { SimplefinError } from '../../clients/simplefin/simplefin-client.ts';
import { addDays, dayOfBankTime, localToday, sqliteUtcTime, utcToday, waitText } from '../../utils/dates.ts';
import { errorMessage } from '../../utils/http-errors.ts';
import { isDebt } from './manual-account-service.ts';
import { guessAccountKind, keepsTransactions, matchReplacedCharges } from './simplefin-helpers.ts';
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
import type { SyncedTransaction } from '../../db/types/transaction.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { ISimplefinAccountStore } from '../../db/interfaces/simplefin-account-store.ts';
import type { ISimplefinLinkStore } from '../../db/interfaces/simplefin-link-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IPendingChargeService } from '../transactions/interfaces/pending-charge-service.ts';
import type { IRuleService } from '../transactions/interfaces/rule-service.ts';
import type { IMortgageService } from './interfaces/mortgage-service.ts';
import type { ISimplefinSyncService } from './interfaces/simplefin-sync-service.ts';
import type { SyncResult, SyncTrigger } from './types/sync.ts';

const DEFAULT_TIMEZONE = 'America/Denver';
const MIN_HOURS: Record<SyncTrigger, number> = {
  auto: SIMPLEFIN_AUTO_SYNC_HOURS,
  button: SIMPLEFIN_BUTTON_SYNC_HOURS,
  link: 0,
};

// Ids of ours, since SimpleFIN's are unique only within a connection or an account.
const makeId = (...parts: string[]): string =>
  `sfin-${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)}`;

// What SimpleFIN says is wrong with this account, or with the bank it is at.
const problemOf = (problems: SimplefinProblem[], a: { conn_id: string; remote_id: string }) =>
  problems.find((p) =>
    p.accountId
      ? p.accountId === a.remote_id && (!p.connId || p.connId === a.conn_id)
      : Boolean(p.connId) && p.connId === a.conn_id,
  );

export class SimplefinSyncService implements ISimplefinSyncService {
  #getSimplefinClient: () => ISimplefinClient;
  #getTimezone: () => string | undefined;
  #linkStore: ILinkStore;
  #simplefinLinkStore: ISimplefinLinkStore;
  #simplefinAccountStore: ISimplefinAccountStore;
  #accountStore: IAccountStore;
  #transactionStore: ITransactionStore;
  #pendingChargeService: IPendingChargeService;
  #ruleService: IRuleService;
  #mortgageService: IMortgageService;
  #transactionRunner: ITransactionRunner;
  #now: () => Date;

  constructor({
    getSimplefinClient,
    getTimezone,
    linkStore,
    simplefinLinkStore,
    simplefinAccountStore,
    accountStore,
    transactionStore,
    pendingChargeService,
    ruleService,
    mortgageService,
    transactionRunner,
    now,
  }: {
    getSimplefinClient: () => ISimplefinClient;
    /** The owner's time zone, for the day a transaction falls on; America/Denver when not set. */
    getTimezone: () => string | undefined;
    linkStore: ILinkStore;
    simplefinLinkStore: ISimplefinLinkStore;
    simplefinAccountStore: ISimplefinAccountStore;
    accountStore: IAccountStore;
    transactionStore: ITransactionStore;
    pendingChargeService: IPendingChargeService;
    ruleService: IRuleService;
    mortgageService: IMortgageService;
    transactionRunner: ITransactionRunner;
    now: () => Date;
  }) {
    this.#getSimplefinClient = getSimplefinClient;
    this.#getTimezone = getTimezone;
    this.#linkStore = linkStore;
    this.#simplefinLinkStore = simplefinLinkStore;
    this.#simplefinAccountStore = simplefinAccountStore;
    this.#accountStore = accountStore;
    this.#transactionStore = transactionStore;
    this.#pendingChargeService = pendingChargeService;
    this.#ruleService = ruleService;
    this.#mortgageService = mortgageService;
    this.#transactionRunner = transactionRunner;
    this.#now = now;
  }

  async syncSimplefinLink(itemId: string, accessUrl: string, trigger: SyncTrigger): Promise<SyncResult> {
    const skipped = this.#getSkipReason(itemId, trigger);
    if (skipped) return { skipped };
    this.#simplefinLinkStore.setSimplefinLastTried(itemId, sqliteUtcTime(this.#now()));
    try {
      const from = addDays(utcToday(this.#now()), 1 - SIMPLEFIN_WINDOW_DAYS);
      const answer = await this.#ask(itemId, accessUrl, { from });
      const recent = this.#transactionRunner.runInTransaction(() => this.#saveRecent(itemId, answer, from));
      const older = answer.problems.some((p) => p.tooManyRequests) ? 0 : await this.#fetchHistory(itemId, accessUrl);
      return { ...recent, added: recent.added + older };
    } catch (err) {
      // The connection can be removed while a request is out: there is nothing to record it on.
      if (!this.#linkStore.getLinkById(itemId)) return { removed: true };
      const message = err instanceof SimplefinError ? err.message : 'Saving what SimpleFIN sent failed.';
      if (!(err instanceof SimplefinError)) console.error('SimpleFIN sync failed:', errorMessage(err));
      this.#linkStore.setLinkError(itemId, message);
      return { error: message };
    }
  }

  // Why not to ask SimpleFIN now, or null to go ahead.
  #getSkipReason(itemId: string, trigger: SyncTrigger): string | null {
    const link = this.#simplefinLinkStore.getSimplefinLink(itemId);
    if (!link || trigger === 'link') return null;
    const today = utcToday(this.#now());
    if (link.paused_on === today || this.#countRequestsToday(itemId) >= SIMPLEFIN_MAX_REQUESTS) {
      return 'SimpleFIN was asked as often as it allows today. It will be asked again tomorrow.';
    }
    if (!link.last_tried_at) return null;
    const secondsAgo = (this.#now().getTime() - Date.parse(`${link.last_tried_at.replace(' ', 'T')}Z`)) / 1000;
    const wait = MIN_HOURS[trigger] * 3600 - secondsAgo;
    // A time ahead of the clock (it was set back) doesn't hold syncs up.
    return secondsAgo >= 0 && wait > 0
      ? `SimpleFIN updates about once a day and was just checked. Try again in ${waitText(wait)}.`
      : null;
  }

  #countRequestsToday(itemId: string): number {
    const link = this.#simplefinLinkStore.getSimplefinLink(itemId);
    return link?.requests_on === utcToday(this.#now()) ? link.requests_made : 0;
  }

  // One request, counted before it is sent, so one that fails or a restart counts too.
  async #ask(itemId: string, accessUrl: string, query: SimplefinQuery): Promise<SimplefinAnswer> {
    const today = utcToday(this.#now());
    this.#simplefinLinkStore.countSimplefinRequest(itemId, today);
    try {
      const answer = await this.#getSimplefinClient().getAccounts(accessUrl, query);
      if (answer.problems.some((p) => p.tooManyRequests)) this.#simplefinLinkStore.pauseSimplefinLink(itemId, today);
      return answer;
    } catch (err) {
      if (err instanceof SimplefinError && err.tooManyRequests) {
        this.#simplefinLinkStore.pauseSimplefinLink(itemId, today);
      }
      throw err;
    }
  }

  // The last 90 days of every account: balances, transactions and what is wrong with each.
  #saveRecent(
    itemId: string,
    { accounts, problems }: SimplefinAnswer,
    from: string,
  ): { added: number; removed: number; error?: string } {
    // The connection was removed while the request was out; its accounts must not come back.
    if (!this.#linkStore.getLinkById(itemId)) throw new SimplefinError('The SimpleFIN connection was removed.');
    const today = utcToday(this.#now());
    const known = new Map(
      this.#simplefinAccountStore.getSimplefinAccounts().map((a) => [makeId(a.conn_id, a.remote_id), a]),
    );
    const sent = new Set<string>();
    let added = 0;
    let removed = 0;
    for (const account of accounts) {
      // Points and miles aren't dollars.
      if (!/^[A-Z]{3}$/.test(account.currency)) continue;
      const key = makeId(account.connId, account.id);
      sent.add(key);
      const saved = this.#saveAccount(itemId, account, known.get(key));
      const problem = problemOf(problems, saved.synced);
      const complete = !problem && account.transactions !== null;
      const counts =
        complete && keepsTransactions(saved.account)
          ? this.#saveTransactions(saved.account, account.transactions ?? [], { removeGone: true })
          : { added: 0, removed: 0 };
      added += counts.added;
      removed += counts.removed;
      const { synced_through: through, history_before: before } = saved.synced;
      this.#simplefinAccountStore.updateSimplefinAccount({
        ...saved.synced,
        ...(complete && keepsTransactions(saved.account)
          ? // Never synced, or not for so long that this request doesn't reach back to then.
            { synced_through: today, history_before: !through || through < from ? from : before }
          : {}),
        last_error: problem?.message ?? null,
        missing_since: null,
      });
    }
    const general = problems.filter((p) => !p.connId && !p.accountId);
    for (const [key, account] of known) {
      if (sent.has(key)) continue;
      const problem = problemOf(problems, account);
      this.#simplefinAccountStore.updateSimplefinAccount({
        ...account,
        last_error: problem?.message ?? null,
        // Gone only when SimpleFIN had nothing to complain about that could explain it.
        missing_since: account.missing_since ?? (problem || general.length ? null : today),
      });
    }
    this.#ruleService.categorizeAllTransactions();
    this.#mortgageService.updateManualMortgages();
    this.#linkStore.markLinkSynced(itemId);
    const error = this.#describeProblems(problems, accounts);
    if (error) this.#linkStore.setLinkError(itemId, error);
    return { added, removed, ...(error ? { error } : {}) };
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
    return lines.length ? [...new Set(lines)].join(' ') : null;
  }

  // The account's name, bank and balance. A new one gets the kind its name suggests; after that the
  // kind is the owner's to change and a sync leaves it alone.
  #saveAccount(
    itemId: string,
    account: SimplefinAccount,
    synced: SimplefinAccountRow | undefined,
  ): { account: AccountRow; synced: SimplefinAccountRow } {
    const accountId = synced?.account_id ?? makeId(account.connId, account.id);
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
      });
    }
    return {
      account: this.#accountStore.getAccountById(accountId)!, // the rows just saved
      synced: this.#simplefinAccountStore.getSimplefinAccountById(accountId)!,
    };
  }

  // Saves one account's transactions. With `removeGone` the list is everything recent, so a pending
  // charge that isn't in it any more has posted under another id or was dropped.
  #saveTransactions(
    account: AccountRow,
    transactions: SimplefinTransaction[],
    { removeGone }: { removeGone: boolean },
  ): { added: number; removed: number } {
    const store = this.#transactionStore;
    const accountId = account.account_id;
    const rows = transactions.map((t) => this.#toRow(account, t));
    const added = rows.filter((r) => !store.hasTransaction(r.transaction_id));
    for (const row of rows) store.upsertSyncedTransaction(row);
    // A posted transaction a file import already added: SimpleFIN's copy replaces the imported one.
    for (const row of added) if (!row.pending) store.deleteImportedTwin(row, IMPORT_MATCH_DAYS);
    if (!removeGone) return { added: added.length, removed: 0 };
    const ids = new Set(rows.map((r) => r.transaction_id));
    const gone = store.getPendingTransactions(accountId).filter((t) => !ids.has(t.transaction_id));
    if (gone.length) this.#pendingChargeService.movePicksToPosted(matchReplacedCharges(gone, added));
    for (const t of gone) store.deleteTransaction(t.transaction_id);
    return { added: added.length, removed: gone.length };
  }

  #toRow(account: AccountRow, t: SimplefinTransaction): SyncedTransaction {
    const timezone = this.#getTimezone() || DEFAULT_TIMEZONE;
    const id = makeId(account.account_id, t.id);
    const time = t.postedAt ?? t.madeAt;
    return {
      transaction_id: id,
      account_id: account.account_id,
      // A pending one with no time keeps the day it was first seen.
      date:
        time !== null
          ? dayOfBankTime(time, timezone)
          : (this.#transactionStore.getTransactionById(id)?.date ?? localToday(timezone, this.#now())),
      authorized_date: t.madeAt !== null ? dayOfBankTime(t.madeAt, timezone) : null,
      name: t.description,
      merchant_name: null,
      // SimpleFIN counts money coming in as positive; the app counts money going out.
      amount: -t.amount || 0,
      iso_currency_code: account.iso_currency_code,
      pending: t.pending ? 1 : 0,
      plaid_category_primary: null,
      plaid_category_detailed: null,
      plaid_category_confidence: null,
    };
  }

  // Older transactions, 90 days at a time, for accounts that still need them: until 90 days come
  // back empty or two years are in. Each step is saved, so one that fails is asked for again next
  // time and nothing before it is lost. Returns how many transactions came in.
  async #fetchHistory(itemId: string, accessUrl: string): Promise<number> {
    const oldest = addDays(utcToday(this.#now()), -SIMPLEFIN_HISTORY_DAYS);
    const failed = new Set<string>();
    let added = 0;
    while (this.#countRequestsToday(itemId) < SIMPLEFIN_MAX_HISTORY_REQUESTS) {
      const waiting = this.#simplefinAccountStore
        .getSimplefinAccounts()
        .filter((a) => a.history_before && !a.last_error && !a.missing_since && !failed.has(a.account_id));
      if (!waiting.length) break;
      // Those at the same day go in one request.
      const before = waiting.map((a) => a.history_before!).reduce((a, b) => (a > b ? a : b));
      const from = addDays(before, -SIMPLEFIN_WINDOW_DAYS);
      const group = waiting.filter((a) => a.history_before === before);
      const answer = await this.#ask(itemId, accessUrl, {
        from,
        before,
        accountIds: [...new Set(group.map((a) => a.remote_id))],
      });
      added += this.#transactionRunner.runInTransaction(() => {
        let count = 0;
        for (const { account_id: accountId } of group) {
          // Read again: its kind may have changed, or it may be gone, while the request was out.
          const synced = this.#simplefinAccountStore.getSimplefinAccountById(accountId);
          const account = this.#accountStore.getAccountById(accountId);
          const sent = answer.accounts.find((a) => a.connId === synced?.conn_id && a.id === synced?.remote_id);
          const general = answer.problems.some((p) => !p.connId && !p.accountId);
          if (!synced || !account || synced.history_before !== before || !sent?.transactions) {
            failed.add(accountId);
            continue;
          }
          if (general || problemOf(answer.problems, synced)) {
            failed.add(accountId);
            continue;
          }
          // Pending ones belong to the recent list, which decides when they are gone.
          const posted = sent.transactions.filter((t) => !t.pending);
          count += this.#saveTransactions(account, posted, { removeGone: false }).added;
          this.#simplefinAccountStore.updateSimplefinAccount({
            ...synced,
            history_before: posted.length && from > oldest ? from : null,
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
    return added;
  }
}
