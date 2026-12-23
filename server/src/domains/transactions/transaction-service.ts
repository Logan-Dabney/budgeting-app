// Transactions: the list the Activity screen shows, and changing one transaction by hand
// (its category or its fund, optionally remembering the choice as a rule for the merchant;
// or your note, your name for it and whether it is hidden).
import { rulePatternFor, ruleFields } from './rule-service.ts';
import { checkOwedCategory } from './split-service.ts';
import { effectiveTaxTag } from '../taxes/tax-service.ts';
import { round2 } from '../../utils/money.ts';
import { hasOwnKey } from '../../utils/values.ts';
import { MAX_TRANSACTION_NAME_LENGTH, MAX_TRANSACTION_NOTE_LENGTH } from '../../config/constants.ts';
import { badRequest, notFound } from '../../utils/http-errors.ts';
import { monthOf } from '../../utils/dates.ts';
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

// A note or name from the app: a string (trimmed; blank clears it) or null. 400 when too long.
function checkText(value: unknown, field: string, max: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw badRequest(`${field} must be text or null`);
  const text = value.trim();
  if (text.length > max) throw badRequest(`${field} can be at most ${max} characters`);
  return text || null;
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
    this.#transactionRunner = transactionRunner;
  }

  getFirstMonth(currentMonth: string): string {
    const first = this.#transactionStore.getFirstTransactionDate();
    return first && monthOf(first) < currentMonth ? monthOf(first) : currentMonth;
  }

  // The transaction list the Activity screen shows: filtered by dates,
  // account, category (a split counts if one of its parts is in it) and text,
  // newest first, with tax tags, receipt counts, splits and funds filled in.
  getTransactions(query: ActivityQuery = {}): ActivityItem[] {
    const { from, to, account_id: accountId } = query;
    // At least 1: SQLite reads LIMIT -1 as no limit at all.
    const limit = Math.max(1, Math.min(Number(query.limit) || 200, MAX_TRANSACTIONS));
    // A split transaction is in a category if one of its parts is.
    const categoryId = query.category_id ? Number(query.category_id) : null;
    const showHidden = query.show_hidden === 'true' || query.show_hidden === '1';
    const rows: ActivityItem[] = this.#activityReport.getActivityNewestFirst(
      { from, to, accountId, categoryId, q: query.q, showHidden },
      limit,
    );
    const splits = this.#splitService.getSplitsOfTransactions(rows.map((t) => t.transaction_id));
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
}
