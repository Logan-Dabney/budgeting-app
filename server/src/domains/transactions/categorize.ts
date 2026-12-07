// Turning Plaid's categories into a short list of budget categories, with the
// user's own rules and fixes taking priority.
import { badRequest, notFound } from '../../utils/http-errors.ts';
import { CATEGORY_KINDS } from '../../config/constants.ts';
import type { CategoryKind } from '../../../../shared/types/categories.ts';
import type { RuleRow } from '../../db/types/rule.ts';
import type { Data } from '../../db/index.ts';

// Plaid "detailed" categories checked first, then "primary" ones.
const DETAILED_MAP = {
  FOOD_AND_DRINK_GROCERIES: 'Groceries',
  RENT_AND_UTILITIES_RENT: 'Housing',
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: 'Housing',
  LOAN_PAYMENTS_CAR_PAYMENT: 'Transportation',
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: 'Transfers',
};

const PRIMARY_MAP = {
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

export function plaidCategoryName(primary, detailed) {
  return DETAILED_MAP[detailed] || PRIMARY_MAP[primary] || 'Uncategorized';
}

// Does one rule catch this transaction? Its words must appear in the merchant
// or description; a rule can also be limited by amount (ignoring sign) and,
// for rules that only look forward, to transactions from its start day on.
export function ruleMatches(rule, txn) {
  const text = `${txn.merchant_name || ''} ${txn.name || ''}`.toLowerCase();
  if (!text.includes(String(rule.pattern).toLowerCase())) return false;
  const amount = Math.abs(Number(txn.amount) || 0);
  if (rule.min_amount != null && amount < rule.min_amount) return false;
  if (rule.max_amount != null && amount > rule.max_amount) return false;
  if (rule.starts_on && txn.date && txn.date < rule.starts_on) return false;
  return true;
}

// Rules are matched newest first, so a newer rule wins over an older one.
export function matchRule(rules, txn) {
  return rules.find((r) => ruleMatches(r, txn));
}

// Re-categorize every transaction the user hasn't set by hand.
// Runs as one transaction (or a savepoint inside the caller's), which keeps
// it fast on a long history and all-or-nothing.
export function categorizeAll(data: Data) {
  return data.transaction(() => categorizeAllNow(data));
}

function categorizeAllNow(data: Data) {
  const byName = new Map(data.categories.getCategoryNamesInDisplayOrder().map((c) => [c.name, c.id]));
  const fallback = byName.get('Uncategorized') ?? null;
  const rules = data.rules.getRulesNewestFirst();
  const txns = data.transactions.getTransactionsWithoutHandPickedCategory();
  let changed = 0;
  for (const t of txns) {
    const rule = matchRule(rules, t);
    let categoryId, source;
    if (rule) {
      categoryId = rule.category_id;
      source = 'rule';
    } else {
      categoryId = byName.get(plaidCategoryName(t.plaid_category_primary, t.plaid_category_detailed)) ?? fallback;
      source = 'plaid';
    }
    if (categoryId !== t.category_id || source !== t.category_source) {
      data.transactions.setTransactionCategory(t.transaction_id, categoryId, source);
      changed++;
    }
  }
  // Rules can also say which sinking fund pays for what they catch.
  assignFunds(data);
  return changed;
}

/**
 * Let auto-rules choose the sinking fund for every transaction you haven't set by
 * hand: the newest matching rule that names a fund wins. Split transactions
 * use each part's own fund instead.
 */
export function assignFunds(data: Data) {
  const rules = data.rules.getRulesNewestFirst({ onlyWithFund: true });
  const txns = data.transactions.getTransactionsWithoutHandPickedFund();
  let changed = 0;
  for (const t of txns) {
    const rule = rules.length ? matchRule(rules, t) : null;
    const fundId = rule?.fund_id ?? null;
    const source = rule ? 'rule' : null;
    if (fundId !== t.fund_id || source !== t.fund_source) {
      data.transactions.setTransactionFund(t.transaction_id, fundId, source);
      changed++;
    }
  }
  return changed;
}

// The text a "remember this" rule should match for a transaction.
export function rulePatternFor(txn) {
  return (txn.merchant_name || txn.name || '').trim();
}

// Turn what the app sent into a clean rule: trimmed text, a category, an
// optional amount range, and whether it re-sorts past transactions.
export function ruleFields(body, existing: Partial<RuleRow> = {}, today = todayIso()) {
  const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Math.abs(Number(v)));
  const has = (k) => body && Object.prototype.hasOwnProperty.call(body, k);
  const fields = {
    pattern: String(has('pattern') ? body.pattern : (existing.pattern ?? '')).trim(),
    category_id: Number(has('category_id') ? body.category_id : existing.category_id),
    min_amount: has('min_amount') ? num(body.min_amount) : (existing.min_amount ?? null),
    max_amount: has('max_amount') ? num(body.max_amount) : (existing.max_amount ?? null),
    starts_on: existing.starts_on ?? null,
    fund_id: has('fund_id')
      ? body.fund_id === '' || body.fund_id == null
        ? null
        : Number(body.fund_id)
      : (existing.fund_id ?? null),
  };
  if (has('apply_past')) {
    // Turning "past ones too" off starts the rule today (or keeps its old start day).
    fields.starts_on = body.apply_past === false ? existing.starts_on || today : null;
  }
  return fields;
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The same words with the same amount range count as the same rule.
function sameRuleId(data: Data, f, exceptId = 0) {
  return data.rules.getSameRuleId(f, exceptId);
}

// Add a rule, or point an existing rule with the same text at the new category.
// Either way it becomes the newest rule, so it wins over older ones.
export function saveRule(data: Data, pattern, categoryId?, options = {}) {
  const f = typeof pattern === 'object' ? pattern : ruleFields({ pattern, category_id: categoryId, ...options });
  const old = sameRuleId(data, f);
  if (old) data.rules.deleteRule(old);
  return data.rules.insertRule({ ...f, fund_id: f.fund_id ?? null });
}

// Update a rule in place (keeping its place in line), dropping any other rule
// it now duplicates.
export function updateRule(data: Data, id, f) {
  const clash = sameRuleId(data, f, id);
  if (clash) data.rules.deleteRule(clash);
  data.rules.updateRule(id, { ...f, fund_id: f.fund_id ?? null });
}

// "Also change ones I picked by hand": hand them back to the rules, but only
// the ones this rule catches.
export function releaseHandPicked(data: Data, rule) {
  const picked = data.transactions.getTransactionsWithHandPickedCategory().filter((t) => ruleMatches(rule, t));
  for (const t of picked) data.transactions.releaseCategoryPick(t.transaction_id);
  return picked.length;
}

// Every rule with how many transactions it currently sorts (the newest
// matching rule wins, and categories you picked by hand don't count).
export function rulesWithCounts(data: Data) {
  const rules = data.reports.rules.getRulesWithCategoryNewestFirst();
  const counts = new Map(rules.map((r) => [r.id, 0]));
  const txns = data.transactions.getTransactionsWithoutHandPickedCategory();
  for (const t of txns) {
    const rule = matchRule(rules, t);
    if (rule) counts.set(rule.id, counts.get(rule.id) + 1);
  }
  return rules.map((r) => ({ ...r, matches: counts.get(r.id) }));
}

// What a rule would catch, before saving it: how many past transactions it
// would sort (none if it only looks forward), how many of those you picked by
// hand (left alone unless you say so), and a few example merchants.
export function previewRule(
  data: Data,
  query: string | { pattern?: string; apply_past?: string | boolean } = {},
  today = undefined,
) {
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
  if (!f.pattern) return { matches: 0, by_hand: 0, examples: [] };
  const all = data.transactions.getAllTransactions().filter((t) => ruleMatches({ ...f, starts_on: null }, t));
  const hits = f.starts_on ? all.filter((t) => t.date >= f.starts_on) : all;
  return {
    matches: hits.length,
    by_hand: hits.filter((t) => t.category_source === 'user').length,
    past: all.length,
    examples: [...new Set(all.map((t) => t.merchant_name || t.name))].slice(0, 5),
  };
}

// Merchants you've moved to the same category by hand at least twice without
// a rule: good candidates for one.
export function ruleSuggestions(data: Data) {
  const rules = data.rules.getRulesNewestFirst();
  const picks = data.reports.rules.getHandPickedTransactionsWithCategoryName();
  const groups = new Map();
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

// ---- Categories themselves ----------------------------------------------------

const getCategory = (data: Data, id) => data.categories.getCategoryById(Number(id));

function checkCategory({ name, kind }) {
  if (typeof name !== 'string' || !name.trim()) throw badRequest('name is required');
  if (!CATEGORY_KINDS.includes(kind)) throw badRequest(`kind must be one of ${CATEGORY_KINDS.join(', ')}`);
}

export function listCategories(data: Data) {
  return data.categories.getCategoriesInDisplayOrder();
}

export function createCategory(
  data: Data,
  {
    name,
    kind = 'expense',
    monthly_budget: budget = 0,
  }: { name?: string; kind?: CategoryKind; monthly_budget?: number | string } = {},
) {
  checkCategory({ name, kind });
  const max = data.categories.getMaxSortOrder();
  const id = data.categories.insertCategory({
    name: name.trim(),
    kind,
    monthly_budget: Number(budget) || 0,
    sort_order: max + 1,
  });
  return getCategory(data, id);
}

// Only name, kind, monthly_budget and sort_order can change.
export function updateCategory(data: Data, id, body = {}) {
  const cat = getCategory(data, id);
  if (!cat) throw notFound();
  const next = { ...cat };
  for (const key of ['name', 'kind', 'monthly_budget', 'sort_order']) {
    if (body[key] !== undefined) next[key] = body[key];
  }
  checkCategory(next);
  data.categories.updateCategory({
    id: cat.id,
    name: next.name.trim(),
    kind: next.kind,
    monthly_budget: Number(next.monthly_budget) || 0,
    sort_order: Number(next.sort_order) || 0,
  });
  return getCategory(data, cat.id);
}

// Its transactions go back to automatic sorting, and split parts in it move
// to Uncategorized. All or nothing.
export function deleteCategory(data: Data, id) {
  const cat = getCategory(data, id);
  if (!cat) throw notFound();
  if (cat.name === 'Uncategorized') throw badRequest('Uncategorized cannot be deleted');
  data.transaction(() => {
    data.categories.deleteCategory(cat.id);
    data.transactions.releaseCategoryPicksWithoutCategory();
    data.transactionSplits.moveSplitsWithoutCategoryToUncategorized();
    categorizeAll(data);
  });
  return cat.id;
}

// ---- Saving rules from the app --------------------------------------------------
// Each saves the rule and re-sorts transactions together or not at all.

function checkRule(data: Data, f) {
  if (!f.pattern || !f.category_id) return 'pattern and category_id are required';
  if (!data.categories.hasCategory(f.category_id)) return 'Unknown category';
  if (f.min_amount != null && f.max_amount != null && f.min_amount > f.max_amount)
    return 'The smallest amount is bigger than the largest';
  if (f.fund_id != null && !data.funds.hasFund(f.fund_id)) return 'Unknown fund';
  return null;
}

// include_by_hand: also re-sort past transactions you categorized yourself
// that this rule catches.
function afterRuleSaved(data: Data, id, body) {
  const rule = data.rules.getRuleById(id);
  const released = body?.include_by_hand ? releaseHandPicked(data, rule) : 0;
  return { id, recategorized: categorizeAll(data), released };
}

export function addRule(data: Data, body, today) {
  const f = ruleFields(body, {}, today);
  const problem = checkRule(data, f);
  if (problem) throw badRequest(problem);
  return data.transaction(() => afterRuleSaved(data, saveRule(data, f), body));
}

export function changeRule(data: Data, id, body, today) {
  const rule = data.rules.getRuleById(Number(id));
  if (!rule) throw notFound();
  const f = ruleFields(body, rule, today);
  const problem = checkRule(data, f);
  if (problem) throw badRequest(problem);
  return data.transaction(() => {
    updateRule(data, rule.id, f);
    return afterRuleSaved(data, rule.id, body);
  });
}

export function removeRule(data: Data, id) {
  return data.transaction(() => {
    data.rules.deleteRule(Number(id));
    return { recategorized: categorizeAll(data) };
  });
}
