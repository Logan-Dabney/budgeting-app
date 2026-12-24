// Turning Plaid's categories into a short list of budget categories, with the
// user's own rules and fixes taking priority: the auto-rules, and sorting every
// transaction by them.
import { badRequest, notFound } from '../../utils/http-errors.ts';
import { dateShapedOrNull, isSqliteTime } from '../../utils/dates.ts';
import { RULE_PREVIEW_EXAMPLES } from '../../config/constants.ts';
import { hasOwnKey, isObject, toNumberOrNull } from '../../utils/values.ts';
import type { RuleFields, RuleRow, RuleWithCategory } from '../../db/types/rule.ts';
import type { RuleTarget } from '../../db/types/rule-report.ts';
import type { CategorySource } from '../../db/types/transaction.ts';
import type { IRuleStore } from '../../db/interfaces/rule-store.ts';
import type { IReadonlyRuleReport } from '../../db/interfaces/rule-report.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IReadonlyCategoryStore } from '../../db/interfaces/category-store.ts';
import type { IReadonlyFundStore } from '../../db/interfaces/fund-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { IRuleService } from './interfaces/rule-service.ts';
import type { RuleQuery, RuleReplacement, RuleSuggestion, SavedRule } from './types/rule.ts';

// Plaid "detailed" categories checked first, then "primary" ones.
const DETAILED_MAP: Record<string, string> = {
  FOOD_AND_DRINK_GROCERIES: 'Groceries',
  RENT_AND_UTILITIES_RENT: 'Housing',
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: 'Housing',
  LOAN_PAYMENTS_CAR_PAYMENT: 'Transportation',
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: 'Transfers',
};

const PRIMARY_MAP: Record<string, string> = {
  INCOME: 'Income',
  TRANSFER_IN: 'Transfers',
  TRANSFER_OUT: 'Transfers',
  LOAN_PAYMENTS: 'Bills & Services',
  BANK_FEES: 'Bills & Services',
  GENERAL_SERVICES: 'Bills & Services',
  GOVERNMENT_AND_NON_PROFIT: 'Bills & Services',
  ENTERTAINMENT: 'Entertainment',
  FOOD_AND_DRINK: 'Dining Out',
  GENERAL_MERCHANDISE: 'Shopping',
  HOME_IMPROVEMENT: 'Housing',
  MEDICAL: 'Health',
  PERSONAL_CARE: 'Health',
  TRANSPORTATION: 'Transportation',
  TRAVEL: 'Travel',
  RENT_AND_UTILITIES: 'Utilities',
};

export function plaidCategoryName(primary: string | null, detailed: string | null): string {
  // '' is in neither map, as null was not.
  return DETAILED_MAP[detailed ?? ''] || PRIMARY_MAP[primary ?? ''] || 'Uncategorized';
}

// Does one rule catch this transaction? Its words must appear in the merchant
// or description; a rule can also be limited by amount (ignoring sign) and,
// for rules that only look forward, to transactions from its start day on.
export function ruleMatches(
  rule: Pick<RuleFields, 'pattern' | 'min_amount' | 'max_amount' | 'starts_on'>,
  txn: RuleTarget,
): boolean {
  const text = `${txn.merchant_name || ''} ${txn.name || ''}`.toLowerCase();
  if (!text.includes(String(rule.pattern).toLowerCase())) return false;
  const amount = Math.abs(Number(txn.amount) || 0);
  if (rule.min_amount != null && amount < rule.min_amount) return false;
  if (rule.max_amount != null && amount > rule.max_amount) return false;
  if (rule.starts_on && txn.date && txn.date < rule.starts_on) return false;
  return true;
}

// Only the rules that set a category (a fund-only rule leaves it alone).
function withCategory<R extends Pick<RuleFields, 'category_id'>>(rules: R[]): (R & { category_id: number })[] {
  return rules.filter((r): r is R & { category_id: number } => r.category_id != null);
}

// The same rule: the same words (any case), the same amount range and the same kind (fund-only
// or one that sets a category). The rules store finds them the same way.
function isSameRule(
  a: Pick<RuleFields, 'pattern' | 'min_amount' | 'max_amount' | 'category_id'>,
  b: Pick<RuleFields, 'pattern' | 'min_amount' | 'max_amount' | 'category_id'>,
): boolean {
  return (
    a.pattern.toLowerCase() === b.pattern.toLowerCase() &&
    a.min_amount === b.min_amount &&
    a.max_amount === b.max_amount &&
    (a.category_id == null) === (b.category_id == null)
  );
}

// Finds the rule that picks a transaction's fund, from every rule (newest first). Fund-only rules
// come first, as they are there only to pick the fund, then the category rules that name one, each
// newest first. A newer same rule decides for the days it covers, fund or none: one with no fund
// leaves what it catches with none, and the older rule only picks the fund before its start day.
function fundRuleFinder<R extends Pick<RuleRow, 'id'> & RuleFields>(rules: R[]): (txn: RuleTarget) => R | undefined {
  const withFund = rules.filter((r) => r.fund_id != null);
  const candidates = [
    ...withFund.filter((r) => r.category_id == null),
    ...withFund.filter((r) => r.category_id != null),
  ].map((rule) => ({ rule, newer: rules.filter((n) => n.id > rule.id && isSameRule(n, rule)) }));
  return (txn) => candidates.find((c) => ruleMatches(c.rule, txn) && !c.newer.some((n) => ruleMatches(n, txn)))?.rule;
}

// Does a rule that starts on `later` start after one that starts on `earlier`? No start day
// (null) is the earliest: the rule sorts past transactions too.
function startsAfter(later: string | null, earlier: string | null): boolean {
  return later != null && (earlier == null || later > earlier);
}

// Rules are matched newest first, so a newer rule wins over an older one.
export function matchRule<R extends Pick<RuleFields, 'pattern' | 'min_amount' | 'max_amount' | 'starts_on'>>(
  rules: R[],
  txn: RuleTarget,
): R | undefined {
  return rules.find((r) => ruleMatches(r, txn));
}

// The text a "remember this" rule should match for a transaction.
export function rulePatternFor(txn: Pick<RuleTarget, 'merchant_name' | 'name'>): string {
  return (txn.merchant_name || txn.name || '').trim();
}

// Turn what the app sent into a clean rule: trimmed text, a category (or none,
// for a rule that only picks a fund), an optional amount range, and whether it
// re-sorts past transactions. One that doesn't starts on `today`.
export function ruleFields(
  body: Record<string, unknown> | null | undefined,
  existing: Partial<RuleRow>,
  today: string,
): RuleFields {
  // An amount limit is a size: the sign is dropped, and a value that isn't a number clears it.
  const num = (v: unknown) => {
    const n = toNumberOrNull(v);
    return n !== null && Number.isFinite(n) ? Math.abs(n) : null;
  };
  const has = (k: string): boolean => hasOwnKey(body, k);
  // Read only what has() found, so no body reads nothing.
  const values = body ?? {};
  const fields: RuleFields = {
    pattern: String(has('pattern') ? values.pattern : (existing.pattern ?? '')).trim(),
    category_id: has('category_id') ? toNumberOrNull(values.category_id) : (existing.category_id ?? null),
    min_amount: has('min_amount') ? num(values.min_amount) : (existing.min_amount ?? null),
    max_amount: has('max_amount') ? num(values.max_amount) : (existing.max_amount ?? null),
    starts_on: existing.starts_on ?? null,
    fund_id: has('fund_id') ? toNumberOrNull(values.fund_id) : (existing.fund_id ?? null),
  };
  if (has('apply_past')) {
    // Turning "past ones too" off starts the rule today, or keeps its old start day here; a
    // change to a rule that started earlier then starts today (changeRule).
    fields.starts_on = values.apply_past === false ? existing.starts_on || today : null;
  }
  return fields;
}

export class RuleService implements IRuleService {
  #ruleStore: IRuleStore;
  #ruleReport: IReadonlyRuleReport;
  #transactionStore: ITransactionStore;
  #readonlyCategoryStore: IReadonlyCategoryStore;
  #readonlyFundStore: IReadonlyFundStore;
  #transactionRunner: ITransactionRunner;

  constructor({
    ruleStore,
    ruleReport,
    transactionStore,
    readonlyCategoryStore,
    readonlyFundStore,
    transactionRunner,
  }: {
    ruleStore: IRuleStore;
    ruleReport: IReadonlyRuleReport;
    transactionStore: ITransactionStore;
    readonlyCategoryStore: IReadonlyCategoryStore;
    readonlyFundStore: IReadonlyFundStore;
    transactionRunner: ITransactionRunner;
  }) {
    this.#ruleStore = ruleStore;
    this.#ruleReport = ruleReport;
    this.#transactionStore = transactionStore;
    this.#readonlyCategoryStore = readonlyCategoryStore;
    this.#readonlyFundStore = readonlyFundStore;
    this.#transactionRunner = transactionRunner;
  }

  // ---- Sorting transactions ------------------------------------------------------

  // Re-categorize every transaction the user hasn't set by hand, then let the
  // rules pick funds. Returns how many transactions now sit in a different
  // category or fund, of those everyone sees; one that only changed who sorted it (the bank or a rule)
  // into the same place doesn't count. Runs as one transaction (or a savepoint
  // inside the caller's), which keeps it fast on a long history and all-or-nothing.
  categorizeAllTransactions(): number {
    return this.#transactionRunner.runInTransaction(() => {
      const moved = this.#categorizeAllNow();
      // Rules can also say which sinking fund pays for what they catch.
      for (const id of this.#assignFundsNow()) moved.add(id);
      return moved.size;
    });
  }

  // The ids of the transactions everyone sees whose category changed.
  #categorizeAllNow(): Set<string> {
    const byName = new Map<string, number>(
      this.#readonlyCategoryStore.getCategoryNamesInDisplayOrder().map((c) => [c.name, c.id]),
    );
    const fallback = byName.get('Uncategorized') ?? null;
    // A fund-only rule leaves the category alone, so it takes no part here.
    const rules = withCategory(this.#ruleStore.getRulesNewestFirst());
    const txns = this.#transactionStore.getTransactionsWithoutHandPickedCategory();
    const moved = new Set<string>();
    for (const t of txns) {
      const rule = matchRule(rules, t);
      let categoryId: number | null, source: CategorySource;
      if (rule) {
        categoryId = rule.category_id;
        source = 'rule';
      } else {
        categoryId = byName.get(plaidCategoryName(t.plaid_category_primary, t.plaid_category_detailed)) ?? fallback;
        source = 'plaid';
      }
      if (categoryId !== t.category_id || source !== t.category_source) {
        this.#transactionStore.setTransactionCategory(t.transaction_id, categoryId, source);
        if (categoryId !== t.category_id && t.shared) moved.add(t.transaction_id);
      }
    }
    return moved;
  }

  /**
   * Let auto-rules choose the sinking fund for every transaction you haven't set by
   * hand: the newest matching fund-only rule wins, then the newest matching
   * category rule that names a fund. Split transactions
   * use each part's own fund instead.
   */
  assignFundsByRules(): number {
    return this.#assignFundsNow().size;
  }

  // The ids of the transactions everyone sees whose fund changed.
  #assignFundsNow(): Set<string> {
    const fundRuleFor = fundRuleFinder(this.#ruleStore.getRulesNewestFirst());
    const txns = this.#transactionStore.getTransactionsWithoutHandPickedFund();
    const moved = new Set<string>();
    for (const t of txns) {
      const rule = fundRuleFor(t);
      const fundId = rule?.fund_id ?? null;
      const source = rule ? 'rule' : null;
      if (fundId !== t.fund_id || source !== t.fund_source) {
        this.#transactionStore.setTransactionFund(t.transaction_id, fundId, source);
        if (fundId !== t.fund_id && t.shared) moved.add(t.transaction_id);
      }
    }
    return moved;
  }

  // ---- The rules list ----------------------------------------------------------------

  // Every rule with how many transactions it currently sorts (the newest
  // matching rule wins, and categories you picked by hand don't count). A
  // fund-only rule counts the transactions it picks the fund for instead.
  getRulesWithCounts(): (RuleWithCategory & { matches: number })[] {
    const rules = this.#ruleReport.getRulesWithCategoryNewestFirst();
    const counts = new Map(rules.map((r) => [r.id, 0]));
    const count = (rule: RuleWithCategory | undefined) => {
      if (rule) counts.set(rule.id, (counts.get(rule.id) ?? 0) + 1);
    };
    const categoryRules = withCategory(rules);
    for (const t of this.#transactionStore.getTransactionsWithoutHandPickedCategory()) {
      if (t.shared) count(matchRule(categoryRules, t));
    }
    const fundRuleFor = fundRuleFinder(rules);
    if (rules.some((r) => r.category_id == null)) {
      for (const t of this.#transactionStore.getTransactionsWithoutHandPickedFund()) {
        if (!t.shared) continue;
        const rule = fundRuleFor(t);
        if (rule?.category_id == null) count(rule);
      }
    }
    // Every rule's id is in the map, from 0.
    return rules.map((r) => ({ ...r, matches: counts.get(r.id) ?? 0 }));
  }

  // The category rule that sorted this transaction (the newest one that catches it), or null
  // when no rule did. The sheet names it, since "Shell" also catches "Shell Oil Change".
  getCategoryRuleForTransaction(transactionId: string): RuleRow | null {
    const txn = this.#transactionStore.getTransactionById(transactionId);
    if (!txn) throw notFound();
    if (txn.category_source !== 'rule') return null;
    return matchRule(withCategory(this.#ruleStore.getRulesNewestFirst()), txn) ?? null;
  }

  // What a rule would catch, before saving it: how many past transactions it
  // would sort (none if it only looks forward), how many of those you picked by
  // hand (left alone unless you say so), and a few example merchants (and
  // whether there are more).
  previewRule(
    query: RuleQuery,
    today: string,
  ): { matches: number; by_hand: number; past?: number; examples: string[]; more_examples: boolean } {
    const f = ruleFields(
      typeof query === 'string'
        ? { pattern: query }
        : {
            ...query,
            ...(query.apply_past != null ? { apply_past: !['false', '0', false].includes(query.apply_past) } : {}),
          },
      {},
      today,
    );
    if (!f.pattern) return { matches: 0, by_hand: 0, examples: [], more_examples: false };
    const all = this.#transactionStore.getSharedTransactions().filter((t) => ruleMatches({ ...f, starts_on: null }, t));
    const startsOn = f.starts_on;
    const hits = startsOn ? all.filter((t) => t.date >= startsOn) : all;
    const names = [...new Set(all.map((t) => t.merchant_name || t.name))];
    return {
      matches: hits.length,
      by_hand: hits.filter((t) => t.category_source === 'user').length,
      past: all.length,
      examples: names.slice(0, RULE_PREVIEW_EXAMPLES),
      more_examples: names.length > RULE_PREVIEW_EXAMPLES,
    };
  }

  // Merchants you've moved to the same category by hand at least twice without
  // a rule: good candidates for one.
  getRuleSuggestions(): RuleSuggestion[] {
    const rules = withCategory(this.#ruleStore.getRulesNewestFirst());
    const picks = this.#ruleReport.getSharedHandPickedTransactionsWithCategoryName();
    const groups = new Map<string, RuleSuggestion>();
    for (const t of picks) {
      const pattern = rulePatternFor(t);
      if (!pattern) continue;
      const rule = matchRule(rules, t);
      if (rule && rule.category_id === t.category_id) continue;
      const key = `${pattern.toLowerCase()}|${t.category_id}`;
      const g = groups.get(key) ?? { pattern, category_id: t.category_id, category: t.category, count: 0 };
      g.count++;
      groups.set(key, g);
    }
    return [...groups.values()].filter((g) => g.count >= 2).sort((a, b) => b.count - a.count);
  }

  // ---- Saving rules ------------------------------------------------------------------

  // Add a rule as the newest, so it wins over older ones. It replaces the same rules (the same
  // words, amount range and kind) that start on or after its start day, or all of them when it
  // has none. One that starts earlier stays under it and keeps sorting what came before the new
  // start day, so a rule that only looks forward leaves past transactions where they are, now and
  // in every later re-sort. Returns the rules it replaced, for Undo.
  saveRule(f: RuleFields): RuleReplacement {
    const replaced = this.#ruleStore.getSameRulesNewestFirst(f);
    // Inserted before the old ones go, or SQLite could give the newest one's id to it again, and
    // Undo knows the rules a Save replaced by their older ids.
    const id = this.#ruleStore.insertRule({ ...f, fund_id: f.fund_id ?? null });
    for (const old of replaced) this.#ruleStore.deleteRule(old.id);
    return { id, replaced };
  }

  // Change a rule from Settings. A new category or fund from a later start day (re-sorting past
  // transactions turned off on a rule that starts earlier) goes on as a newer rule on top (saveRule),
  // and the rule stays under it for what came before. Anything else changes the rule in place,
  // keeping its place in line, and drops the same rules it now covers. Returns the id of the rule
  // that has the change.
  #updateRule(rule: RuleRow, f: RuleFields): number {
    if (isSameRule(rule, f) && startsAfter(f.starts_on, rule.starts_on)) {
      // With the same category and fund there is nothing new to sort from that day: it stays as it was.
      return f.category_id !== rule.category_id || f.fund_id !== rule.fund_id ? this.saveRule(f).id : rule.id;
    }
    for (const same of this.#ruleStore.getSameRulesNewestFirst(f, { exceptId: rule.id })) {
      this.#ruleStore.deleteRule(same.id);
    }
    this.#ruleStore.updateRule(rule.id, { ...f, fund_id: f.fund_id ?? null });
    return rule.id;
  }

  // Does this rule catch a transaction everyone sees dated before this day that it can sort: one whose
  // category (when the rule sets one) or fund (when the rule names one) wasn't set by hand?
  #catchesBefore(rule: RuleRow, day: string): boolean {
    const before = (t: { date: string; shared: 0 | 1 }) => t.shared && t.date < day;
    return (
      (rule.category_id != null &&
        this.#transactionStore
          .getTransactionsWithoutHandPickedCategory()
          .some((t) => before(t) && ruleMatches(rule, t))) ||
      (rule.fund_id != null &&
        this.#transactionStore.getTransactionsWithoutHandPickedFund().some((t) => before(t) && ruleMatches(rule, t)))
    );
  }

  // A rule from the app replaces the same rules it covers (saveRule, #updateRule). Keep the
  // fund of the newest one with the same words and kind when the body names none, so "Put every
  // X in Y?" or a suggestion doesn't drop the merchant's fund; a rule changed in Settings that
  // stays the same rule keeps its own. A fund-only rule and a category rule for the same words
  // stay two rules, each with its own start day, so one never moves past transactions the other
  // was told to leave.
  #keepFromSameRule(f: RuleFields, body: Record<string, unknown> | undefined, editing?: RuleRow): RuleFields {
    if (hasOwnKey(body, 'fund_id') || (editing && isSameRule(editing, f))) return f;
    const [same] = this.#ruleStore.getSameRulesNewestFirst(f, { exceptId: editing?.id, anyStart: true });
    return same ? { ...f, fund_id: same.fund_id } : f;
  }

  // "Also change ones I picked by hand": hand them back to the rules, but only
  // the ones this rule catches. A fund-only rule leaves categories alone, so it
  // releases none.
  #releaseHandPicked(rule: RuleRow): number {
    if (rule.category_id == null) return 0;
    const picked = this.#transactionStore
      .getSharedTransactionsWithHandPickedCategory()
      .filter((t) => ruleMatches(rule, t));
    for (const t of picked) this.#transactionStore.releaseCategoryPick(t.transaction_id);
    return picked.length;
  }

  // From the app: each saves the rule and re-sorts transactions together or not at all.

  #checkRule(f: RuleFields): string | null {
    if (!f.pattern) return 'pattern is required';
    // A rule with no category must pick a fund, or it would do nothing.
    if (f.category_id == null && f.fund_id == null) return 'A rule needs a category, a fund or both';
    if (f.category_id != null && !this.#readonlyCategoryStore.hasCategory(f.category_id)) return 'Unknown category';
    if (f.min_amount != null && f.max_amount != null && f.min_amount > f.max_amount)
      return 'The smallest amount is bigger than the largest';
    if (f.fund_id != null && !this.#readonlyFundStore.hasFund(f.fund_id)) return 'Unknown fund';
    return null;
  }

  // include_by_hand: also re-sort past transactions you categorized yourself
  // that this rule catches.
  #afterRuleSaved(id: number, body: Record<string, unknown> | undefined): SavedRule {
    const rule = this.#ruleStore.getRuleById(id)!; // the rule just saved
    const released = body?.include_by_hand ? this.#releaseHandPicked(rule) : 0;
    return { id, recategorized: this.categorizeAllTransactions(), released };
  }

  addRule(body: Record<string, unknown> | undefined, today: string): SavedRule {
    const f = this.#keepFromSameRule(ruleFields(body, {}, today), body);
    const problem = this.#checkRule(f);
    if (problem) throw badRequest(problem);
    return this.#transactionRunner.runInTransaction(() => this.#afterRuleSaved(this.saveRule(f).id, body));
  }

  changeRule(id: unknown, body: Record<string, unknown> | undefined, today: string): SavedRule {
    const rule = this.#ruleStore.getRuleById(Number(id));
    if (!rule) throw notFound();
    const f = this.#keepFromSameRule(ruleFields(body, rule, today), body, rule);
    const others = () => this.#ruleStore.getSameRulesNewestFirst(f, { exceptId: rule.id, anyStart: true });
    // Changing a rule's kind (fund-only or not) onto the words of a rule of that
    // kind would replace that rule and move its past transactions: change that one.
    if ((rule.category_id == null) !== (f.category_id == null) && others().length) {
      throw badRequest(
        f.category_id == null
          ? 'There is already a fund-only rule for these words; change that one'
          : 'There is already a rule for these words that sets a category; change that one',
      );
    }
    const problem = this.#checkRule(f);
    if (problem) throw badRequest(problem);
    if (f.starts_on) {
      // Re-sorting off: transactions before today stay where they are, so a change to a rule that
      // started earlier starts today (a newer rule on top, #updateRule).
      if (f.starts_on < today) f.starts_on = today;
      // New words, amounts or kind: the rule would stop sorting the past transactions it sorts
      // now, and they would move. A new rule leaves them.
      if (!isSameRule(rule, f) && this.#catchesBefore(rule, today)) {
        throw badRequest(
          'That would move past transactions this rule sorted. To leave them where they are, add a new rule instead, or tick “Re-sort past transactions too”.',
        );
      }
      // A newer rule for these words would lose to the change from today, or be replaced by it.
      const changes = !isSameRule(rule, f) || f.category_id !== rule.category_id || f.fund_id !== rule.fund_id;
      if (changes && others().some((same) => same.id > rule.id)) {
        throw badRequest('There is already a newer rule for these words; change that one');
      }
    }
    return this.#transactionRunner.runInTransaction(() => this.#afterRuleSaved(this.#updateRule(rule, f), body));
  }

  // Undo of a Save that made or changed this rule: it goes away, and the rules it replaced
  // (previous, as the Save reported them: a list, or one rule) come back with their own ids and
  // ages, so their places among the rules (newest wins) are the same as before. Then everything is
  // re-sorted.
  undoRuleChange(id: unknown, previous: unknown): { recategorized: number } {
    const rule = this.#ruleStore.getRuleById(Number(id));
    if (!rule) throw notFound('That rule is gone');
    const list = previous == null ? [] : Array.isArray(previous) ? previous : [previous];
    // Oldest first, so each comes back under the ones after it.
    const restore = list.map((p) => this.#ruleToRestore(rule, p)).sort((a, b) => a.id - b.id);
    return this.#transactionRunner.runInTransaction(() => {
      this.#ruleStore.deleteRule(rule.id);
      for (const r of restore) {
        // Never two rules with the same id, and a same rule under it always starts earlier
        // (saveRule): none newer, none it would cover.
        const clash = this.#ruleStore
          .getSameRulesNewestFirst(r, { anyStart: true })
          .some((same) => same.id > r.id || !startsAfter(r.starts_on, same.starts_on));
        if (clash || this.#ruleStore.getRuleById(r.id)) throw badRequest('That rule is already there');
        this.#ruleStore.restoreRule(r);
      }
      return { recategorized: this.categorizeAllTransactions() };
    });
  }

  // One rule a Save replaced or changed, as the app sent it back, checked.
  #ruleToRestore(rule: RuleRow, previous: unknown): RuleRow {
    if (!isObject(previous)) throw badRequest('previous must be a rule, a list of rules or null');
    // The rule it replaced is older (a lower id), or it is the same rule changed in place.
    const oldId = Number(previous.id);
    if (!Number.isInteger(oldId) || oldId < 1 || oldId > rule.id) throw badRequest('previous needs its id');
    if (typeof previous.created_at !== 'string' || !isSqliteTime(previous.created_at)) {
      throw badRequest('previous needs its created_at');
    }
    // Its start day comes from what was sent, so ruleFields needs no today.
    const f = { ...ruleFields(previous, {}, ''), starts_on: dateShapedOrNull(previous.starts_on) };
    // The rule a Save replaced or changed always had the same words.
    if (f.pattern.toLowerCase() !== rule.pattern.toLowerCase()) throw badRequest('previous is a rule for other words');
    const problem = this.#checkRule(f);
    if (problem) throw badRequest(problem);
    return { ...f, id: oldId, created_at: previous.created_at };
  }

  deleteRule(id: unknown): { recategorized: number } {
    return this.#transactionRunner.runInTransaction(() => {
      this.#ruleStore.deleteRule(Number(id));
      return { recategorized: this.categorizeAllTransactions() };
    });
  }
}
