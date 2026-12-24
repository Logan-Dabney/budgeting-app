// Transactions: the list the Activity screen shows, and changing one transaction by hand
// (its category or its fund, optionally remembering the choice as a rule for the merchant;
// or your note, your name for it and whether it is hidden), or several at once.
import { rulePatternFor, ruleFields } from './rule-service.ts';
import { checkOwedCategory } from './split-service.ts';
import { effectiveTaxTag, isTaxTag } from '../taxes/tax-service.ts';
import { round2 } from '../../utils/money.ts';
import { hasOwnKey, isObject } from '../../utils/values.ts';
import {
  MAX_BULK_TRANSACTIONS,
  MAX_TRANSACTION_NAME_LENGTH,
  MAX_TRANSACTION_NOTE_LENGTH,
} from '../../config/constants.ts';
import { badRequest, notFound } from '../../utils/http-errors.ts';
import { monthBounds, monthOf, shiftMonth } from '../../utils/dates.ts';
import type { BulkChange, BulkFields, MonthToCheck, TransactionBefore } from '../../../../shared/types/transactions.ts';
import type { IReadonlyActivityReport } from '../../db/interfaces/activity-report.ts';
import type { IReadonlyTransactionReport } from '../../db/interfaces/transaction-report.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { ITransactionSplitStore } from '../../db/interfaces/transaction-split-store.ts';
import type { IReadonlyCategoryStore } from '../../db/interfaces/category-store.ts';
import type { IRuleStore } from '../../db/interfaces/rule-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { IRuleService } from './interfaces/rule-service.ts';
import type { IReadonlySplitService } from './interfaces/split-service.ts';
import type { IFundService } from '../funds/interfaces/fund-service.ts';
import type { ITransactionService } from './interfaces/transaction-service.ts';
import type { ActivityQuery, ActivityItem, CategoryChange, FundChange, DetailsChange } from './types/transaction.ts';
import type { ISharedCostService } from '../household/interfaces/shared-cost-service.ts';

// Whose accounts the list is for: everyone's own (null), one person's id, or any (undefined).
function readWhose(value: unknown): number | null | undefined {
  if (value === undefined || value === '') return undefined;
  if (value === 'ours') return null;
  const id = typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(id)) throw badRequest("person must be 'ours' or a person's id");
  return id;
}

// A note or name from the app: a string (trimmed; blank clears it) or null. 400 when too long.
function checkText(value: unknown, field: string, max: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw badRequest(`${field} must be text or null`);
  const text = value.trim();
  if (text.length > max) throw badRequest(`${field} can be at most ${max} characters`);
  return text || null;
}

// A bulk change or its Undo names between one and MAX_BULK_TRANSACTIONS transactions. 400 otherwise.
function checkBulkSize(list: unknown, field: string): asserts list is unknown[] {
  if (!Array.isArray(list) || !list.length) throw badRequest(`${field} must list at least one transaction`);
  if (list.length > MAX_BULK_TRANSACTIONS)
    throw badRequest(`At most ${MAX_BULK_TRANSACTIONS} transactions can change at once`);
}

// What a bulk change sets on the transaction itself; sharing it is SharedCostService's.
type BulkSet = Omit<TransactionBefore, 'transaction_id' | 'share'>;

function readBulkShare(fields: Record<string, unknown>): BulkFields['share'] {
  if (!hasOwnKey(fields, 'share')) return undefined;
  const { share } = fields;
  if (share === null) return null;
  if (!isObject(share) || typeof share.person_id !== 'number' || (share.part !== 'usual' && share.part !== 'all'))
    throw badRequest('Unknown share');
  return { person_id: share.person_id, part: share.part };
}

export const MAX_TRANSACTIONS = 2000;

export class TransactionService implements ITransactionService {
  #activityReport: IReadonlyActivityReport;
  #transactionReport: IReadonlyTransactionReport;
  #transactionStore: ITransactionStore;
  #transactionSplitStore: ITransactionSplitStore;
  #readonlyCategoryStore: IReadonlyCategoryStore;
  #ruleStore: IRuleStore;
  #ruleService: IRuleService;
  #splitService: IReadonlySplitService;
  #fundService: IFundService;
  #sharedCostService: ISharedCostService;
  #transactionRunner: ITransactionRunner;

  constructor({
    activityReport,
    transactionReport,
    transactionStore,
    transactionSplitStore,
    readonlyCategoryStore,
    ruleStore,
    ruleService,
    splitService,
    fundService,
    sharedCostService,
    transactionRunner,
  }: {
    activityReport: IReadonlyActivityReport;
    transactionReport: IReadonlyTransactionReport;
    transactionStore: ITransactionStore;
    transactionSplitStore: ITransactionSplitStore;
    readonlyCategoryStore: IReadonlyCategoryStore;
    ruleStore: IRuleStore;
    ruleService: IRuleService;
    splitService: IReadonlySplitService;
    fundService: IFundService;
    sharedCostService: ISharedCostService;
    transactionRunner: ITransactionRunner;
  }) {
    this.#activityReport = activityReport;
    this.#transactionReport = transactionReport;
    this.#transactionStore = transactionStore;
    this.#transactionSplitStore = transactionSplitStore;
    this.#readonlyCategoryStore = readonlyCategoryStore;
    this.#ruleStore = ruleStore;
    this.#ruleService = ruleService;
    this.#splitService = splitService;
    this.#fundService = fundService;
    this.#sharedCostService = sharedCostService;
    this.#transactionRunner = transactionRunner;
  }

  getFirstMonth(currentMonth: string, viewerId: number): string {
    const first = this.#transactionStore.getFirstTransactionDateSeenBy(viewerId);
    return first && monthOf(first) < currentMonth ? monthOf(first) : currentMonth;
  }

  getMonthsToCheck(currentMonth: string, viewerId: number): MonthToCheck[] {
    const months = [shiftMonth(currentMonth, -1), currentMonth];
    const from = monthBounds(months[0]).from;
    const found = this.#activityReport.countToCheckByMonth(from, monthBounds(months[1]).to, viewerId);
    return months.map((month) => found.find((m) => m.month === month) ?? { month, count: 0 });
  }

  setCheckedCategories(body: Record<string, unknown> | undefined): { saved: number } {
    const list = body?.transactions;
    checkBulkSize(list, 'transactions');
    const checked = list.map((t) => {
      if (!isObject(t)) throw badRequest('transactions must be a list of transactions');
      const categoryId = t.category_id === null ? null : Number(t.category_id);
      if (categoryId !== null && !this.#readonlyCategoryStore.hasCategory(categoryId))
        throw badRequest('Unknown category');
      return { id: String(t.transaction_id), categoryId };
    });
    let saved = 0;
    this.#transactionRunner.runInTransaction(() => {
      for (const { id, categoryId } of checked) {
        if (!this.#transactionStore.hasTransaction(id)) continue;
        this.#transactionStore.setCheckedCategory(id, categoryId);
        saved++;
      }
    });
    return { saved };
  }

  // The transaction list the Activity screen shows: filtered by dates,
  // account, category (a split counts if one of its parts is in it) and text,
  // newest first, with tax tags, receipt counts, splits and funds filled in.
  getTransactions(query: ActivityQuery, viewerId: number): ActivityItem[] {
    const { from, to, account_id: accountId } = query;
    // At least 1: SQLite reads LIMIT -1 as no limit at all.
    const limit = Math.max(1, Math.min(Number(query.limit) || 200, MAX_TRANSACTIONS));
    // A split transaction is in a category if one of its parts is.
    const categoryId = query.category_id ? Number(query.category_id) : null;
    const showHidden = query.show_hidden === 'true' || query.show_hidden === '1';
    const toCheck = query.to_check === 'true' || query.to_check === '1';
    const rows: ActivityItem[] = this.#activityReport.getActivityNewestFirst(
      { viewerId, from, to, accountId, personId: readWhose(query.person), categoryId, q: query.q, showHidden, toCheck },
      limit,
    );
    const splits = this.#splitService.getSplitsOfTransactions(rows.map((t) => t.transaction_id));
    const shares = this.#sharedCostService.getSharesOfTransactions(rows.map((t) => t.transaction_id));
    const funds = this.#fundService.getFundLabels();
    const fundOf = (id: number | null): string | null => (id ? (funds.get(id)?.label ?? null) : null);
    return rows.map((t) => {
      const { tag, source } = effectiveTaxTag(t);
      const parts = (splits.get(t.transaction_id) ?? []).map((p) => ({ ...p, fund: fundOf(p.fund_id) }));
      t.fund = fundOf(t.fund_id);
      const out: ActivityItem = {
        ...t,
        tax_tag: tag,
        tax_tag_source: source,
        tax_tag_set: t.tax_tag ?? null,
        splits: parts,
        share: shares.get(t.transaction_id) ?? null,
      };
      // How much of it counts toward the category you filtered by.
      if (categoryId && parts.length) {
        out.category_amount = round2(
          parts.filter((s) => s.category_id === categoryId).reduce((sum, s) => sum + s.counted, 0),
        );
      } else if (categoryId && t.pays_back) out.category_amount = t.counted;
      return out;
    });
  }

  // Change one transaction's category (null: back to automatic). With remember:
  // true, also create a rule so future transactions from the same merchant land
  // there too (apply_past: false keeps past ones where they are; left out, an
  // existing rule keeps its start day). The merchant's existing rule keeps its
  // fund. The reply's rule.previous is the merchant's rules it replaced, as they
  // were, so the app can undo it (POST /rules/:id/undo).
  changeTransactionCategory(
    transactionId: string,
    body: Record<string, unknown> | undefined,
    today: string,
  ): CategoryChange {
    const txn = this.#transactionStore.getTransactionById(transactionId);
    if (!txn) throw notFound();
    const { category_id: categoryId, remember, apply_past: applyPast } = body || {};
    let rule: CategoryChange['rule'] = null;
    if (categoryId !== null && !this.#readonlyCategoryStore.hasCategory(Number(categoryId))) {
      throw badRequest('Unknown category');
    }
    this.#checkRemember(txn.transaction_id, remember);
    const owed = this.#transactionSplitStore.getSplitsInOrder(txn.transaction_id).some((s) => s.owed_by !== null);
    if (owed && categoryId !== null) checkOwedCategory(this.#readonlyCategoryStore.getCategoryById(Number(categoryId)));
    // The category, splits, rule and re-sort are saved together or not at all.
    this.#transactionRunner.runInTransaction(() => {
      if (categoryId === null) {
        // Back to automatic.
        this.#transactionStore.releaseCategoryPick(txn.transaction_id);
        this.#ruleService.categorizeAllTransactions();
      } else {
        this.#transactionStore.setTransactionCategory(txn.transaction_id, Number(categoryId), 'user');
        // One category for the whole thing replaces a split, unless someone owes you a part: then every
        // part moves there, and what they owe stays.
        if (owed) this.#transactionSplitStore.setCategoryOfSplits(txn.transaction_id, Number(categoryId));
        else this.#transactionSplitStore.deleteSplitsOfTransaction(txn.transaction_id);
        this.#sharedCostService.fitSharesToCharges();
        const pattern = rulePatternFor(txn);
        if (remember && pattern) {
          // Start from the merchant's plain category rule, if there is one, so its fund
          // stays. A fund-only rule for the merchant stays as it is, with its own start day.
          const existing = this.#ruleStore.getPlainRuleForPattern(pattern, { fundOnly: false });
          const f = ruleFields(
            {
              pattern,
              category_id: categoryId,
              ...(hasOwnKey(body, 'apply_past') ? { apply_past: applyPast !== false } : {}),
            },
            existing ?? {},
            today,
          );
          // Leaving the past ones out starts the new rule today, even when the merchant's rule
          // started earlier, so the ones since then stay where they are too: that rule stays
          // under the new one and keeps sorting them (saveRule).
          if (applyPast === false) f.starts_on = today;
          const saved = this.#ruleService.saveRule(f);
          rule = {
            id: saved.id,
            pattern,
            recategorized: this.#ruleService.categorizeAllTransactions(),
            previous: saved.replaced,
          };
        }
      }
    });
    return {
      ...this.#transactionReport.getTransactionWithCategory(txn.transaction_id),
      splits: this.#transactionReport.getSplitPartsInOrder(txn.transaction_id),
      rule,
    };
  }

  // Everyone sees the rules, so one from a transaction only you see would name its merchant.
  #checkRemember(transactionId: string, remember: unknown): void {
    if (remember && !this.#transactionStore.isSharedTransaction(transactionId))
      throw badRequest('This one is only visible to you, and everyone sees the rules, so it can’t make one');
  }

  // Your note, your name for it and hidden. Each of note, display_name and hidden is
  // optional and a field left out keeps its value; note and display_name take null
  // (or blank) to clear, hidden takes true or false.
  changeTransactionDetails(transactionId: string, body: Record<string, unknown> | undefined): DetailsChange {
    const txn = this.#transactionStore.getTransactionById(transactionId);
    if (!txn) throw notFound();
    const fields = body ?? {};
    let hidden = Boolean(txn.hidden);
    if (hasOwnKey(fields, 'hidden')) {
      if (typeof fields.hidden !== 'boolean') throw badRequest('hidden must be true or false');
      hidden = fields.hidden;
    }
    const was = this.#transactionStore.getTransactionNote(txn.transaction_id);
    const note = {
      note: hasOwnKey(fields, 'note')
        ? checkText(fields.note, 'note', MAX_TRANSACTION_NOTE_LENGTH)
        : (was?.note ?? null),
      display_name: hasOwnKey(fields, 'display_name')
        ? checkText(fields.display_name, 'display_name', MAX_TRANSACTION_NAME_LENGTH)
        : (was?.display_name ?? null),
    };
    this.#transactionRunner.runInTransaction(() => {
      this.#transactionStore.setTransactionHidden(txn.transaction_id, hidden);
      this.#transactionStore.setTransactionNote(txn.transaction_id, note);
      // What is shared keeps the charge's name, for when the charge is gone.
      this.#sharedCostService.fitSharesToCharges();
    });
    return { transaction_id: txn.transaction_id, ...note, hidden: hidden ? 1 : 0 };
  }

  // Which sinking fund paid for this. fund_id: a fund or group, null = none,
  // 'auto' = let auto-rules decide. remember: true also makes the merchant's
  // rule send future ones to the same fund, or adds a fund-only rule (no
  // category, so it leaves every category where it is).
  changeTransactionFund(transactionId: string, body: Record<string, unknown> | undefined, today: string): FundChange {
    const txn = this.#transactionStore.getTransactionById(transactionId);
    if (!txn) throw notFound();
    const fundId = body?.fund_id === 'auto' ? 'auto' : this.#fundService.checkFundId(body?.fund_id);
    this.#checkRemember(txn.transaction_id, body?.remember);
    let rule: FundChange['rule'] = null;
    const pattern = rulePatternFor(txn);
    const out = this.#transactionRunner.runInTransaction(() => {
      const saved = this.#fundService.setTransactionFund(txn.transaction_id, fundId);
      if (body?.remember && fundId != null && fundId !== 'auto' && pattern) {
        // Reuse the merchant's plain rule if there is one, so its category and start day
        // stay: its fund-only rule first (the one that already picks the fund), then its
        // category rule.
        const existing =
          this.#ruleStore.getPlainRuleForPattern(pattern, { fundOnly: true }) ??
          this.#ruleStore.getPlainRuleForPattern(pattern, { fundOnly: false });
        let id: number;
        const previous = existing ? { ...existing } : null;
        if (existing) {
          this.#ruleStore.setRuleFund(existing.id, fundId);
          id = existing.id;
        } else {
          id = this.#ruleService.saveRule(
            ruleFields(
              { pattern, category_id: null, fund_id: fundId, apply_past: body.apply_past !== false },
              {},
              today,
            ),
          ).id;
        }
        rule = { id, pattern, moved: this.#ruleService.categorizeAllTransactions(), previous };
      }
      return saved;
    });
    return {
      transaction_id: txn.transaction_id,
      ...out,
      fund: out?.fund_id ? this.#fundService.getFundLabels().get(out.fund_id)?.label : null,
      rule,
    };
  }

  // The same change to several transactions, from Activity's Select. A split's parts each have their
  // own category and fund, and what someone owes you must stay in a spending category, so those keep
  // both; their tax tag and hidden still change.
  // null and 'auto' hand one back to automatic sorting, which is only for Undo.
  changeTransactions(body: Record<string, unknown> | undefined, personId: number): BulkChange {
    const fields = body ?? {};
    checkBulkSize(fields.ids, 'ids');
    const ids = new Set(fields.ids.map(String));
    const change = this.#checkBulkFields(fields);
    if (change.category_id === null) throw badRequest('Unknown category');
    if (change.fund_id === 'auto') throw badRequest('Unknown fund');
    if (change.tax_tag === null) throw badRequest('Unknown tax tag');
    const { category_id: categoryId, fund_id: fundId, ...anyCharge } = change;
    const share = readBulkShare(fields);
    if (!Object.keys(change).length && share === undefined) throw badRequest('Pick something to change');
    const out: BulkChange = { changed: 0, kept: 0, not_shared: 0, missing: 0, before: [] };
    this.#transactionRunner.runInTransaction(() => {
      for (const id of ids) {
        const txn = this.#transactionStore.getTransactionById(id);
        if (!txn) {
          out.missing++;
          continue;
        }
        const keeps =
          (categoryId !== undefined || fundId !== undefined) &&
          this.#transactionSplitStore.getSplitsInOrder(id).length > 0;
        if (keeps) out.kept++;
        const mine: BulkSet = keeps ? anyCharge : change;
        const before: TransactionBefore = {
          transaction_id: id,
          ...(mine.category_id !== undefined && {
            category_id: txn.category_source === 'user' ? txn.category_id : null,
          }),
          ...(mine.fund_id !== undefined && { fund_id: txn.fund_source === 'user' ? txn.fund_id : ('auto' as const) }),
          ...(mine.tax_tag !== undefined && { tax_tag: this.#transactionStore.getTransactionTaxTag(id) }),
          ...(mine.hidden !== undefined && { hidden: Boolean(txn.hidden) }),
        };
        this.#applyBulkFields(id, mine);
        if (share !== undefined) {
          const was = this.#sharedCostService.getSharesOfTransactions([id]).get(id) ?? null;
          // After the category: whether it is spending depends on that.
          if (this.#sharedCostService.setShareOfOne(id, personId, share)) before.share = was;
          else if (share) out.not_shared++;
        }
        if (Object.keys(before).length === 1) continue; // nothing but its id: it stays as it was
        out.before.push(before);
        out.changed++;
      }
    });
    return out;
  }

  // Puts back what changeTransactions changed. What you hadn't picked goes back to the rules and the
  // bank, which sort it again. One a sync has replaced since is left out.
  restoreTransactions(body: Record<string, unknown> | undefined, personId: number): { restored: number } {
    const list = body?.transactions;
    checkBulkSize(list, 'transactions');
    const changes = list.map((t) => {
      if (!isObject(t)) throw badRequest('transactions must be a list of transactions');
      return {
        id: String(t.transaction_id),
        fields: this.#checkBulkFields(t),
        ...(hasOwnKey(t, 'share') && { share: t.share as TransactionBefore['share'] }), // checked by restoreShare
      };
    });
    let restored = 0;
    this.#transactionRunner.runInTransaction(() => {
      for (const { id, fields, share } of changes) {
        if (!this.#transactionStore.hasTransaction(id)) continue;
        this.#applyBulkFields(id, fields);
        if (share === undefined || this.#sharedCostService.restoreShare(id, personId, share)) restored++;
      }
      this.#ruleService.categorizeAllTransactions();
    });
    return { restored };
  }

  // The fields of a bulk change that were sent, checked.
  #checkBulkFields(fields: Record<string, unknown>): BulkSet {
    const out: BulkSet = {};
    if (hasOwnKey(fields, 'category_id')) {
      const id = fields.category_id === null ? null : Number(fields.category_id);
      if (id !== null && !this.#readonlyCategoryStore.hasCategory(id)) throw badRequest('Unknown category');
      out.category_id = id;
    }
    if (hasOwnKey(fields, 'fund_id')) {
      out.fund_id = fields.fund_id === 'auto' ? 'auto' : this.#fundService.checkFundId(fields.fund_id);
    }
    if (hasOwnKey(fields, 'tax_tag')) {
      const tag = fields.tax_tag;
      if (tag !== null && tag !== 'none' && !isTaxTag(tag)) throw badRequest('Unknown tax tag');
      out.tax_tag = tag as string | null;
    }
    if (hasOwnKey(fields, 'hidden')) {
      if (typeof fields.hidden !== 'boolean') throw badRequest('hidden must be true or false');
      out.hidden = fields.hidden;
    }
    return out;
  }

  // Writes them to one transaction. One handed back to automatic sorting is sorted by the caller.
  #applyBulkFields(transactionId: string, fields: BulkSet): void {
    const transactions = this.#transactionStore;
    if (fields.category_id === null) transactions.releaseCategoryPick(transactionId);
    else if (fields.category_id !== undefined)
      transactions.setTransactionCategory(transactionId, fields.category_id, 'user');
    if (fields.fund_id === 'auto') transactions.setTransactionFund(transactionId, null, null);
    else if (fields.fund_id !== undefined) transactions.setTransactionFund(transactionId, fields.fund_id, 'user');
    if (fields.tax_tag !== undefined) transactions.setTransactionTaxTag(transactionId, fields.tax_tag);
    if (fields.hidden !== undefined) transactions.setTransactionHidden(transactionId, fields.hidden);
  }
}
