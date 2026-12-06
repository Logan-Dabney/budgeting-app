// Turning Plaid's categories into a short list of budget categories, with the
// user's own rules and fixes taking priority.
import { transaction, dataFor } from './db/index.ts';
import { assignFunds } from './funds.js';
import { badRequest, notFound } from './errors.js';
import { CATEGORY_KINDS } from './constants.js';

export const DEFAULT_CATEGORIES = [
  { name: 'Income', kind: 'income' },
  { name: 'Housing', kind: 'expense' },
  { name: 'Utilities', kind: 'expense' },
  { name: 'Groceries', kind: 'expense' },
  { name: 'Dining Out', kind: 'expense' },
  { name: 'Transportation', kind: 'expense' },
  { name: 'Shopping', kind: 'expense' },
  { name: 'Health', kind: 'expense' },
  { name: 'Entertainment', kind: 'expense' },
  { name: 'Travel', kind: 'expense' },
  { name: 'Bills & Services', kind: 'expense' },
  { name: 'Uncategorized', kind: 'expense' },
  { name: 'Transfers', kind: 'transfer' },
];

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

// Runs inside openDatabase, after the tables are made (never while modules load).
export function seedDefaults(db) {
  const { seed } = dataFor(db).categories;
  if (seed.count() === 0) {
    DEFAULT_CATEGORIES.forEach((c, i) => seed.insert(c.name, c.kind, i));
  }
  const goals = db.prepare('SELECT COUNT(*) AS n FROM goals WHERE is_emergency_fund = 1').get().n;
  if (goals === 0) {
    db.prepare("INSERT INTO goals (name, is_emergency_fund) VALUES ('Emergency fund', 1)").run();
  }
}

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
export function categorizeAll(db) {
  return transaction(db, () => categorizeAllNow(db));
}

function categorizeAllNow(db) {
  const { read, rules: ruleStore } = dataFor(db).categories;
  const byName = new Map(read.names().map((c) => [c.name, c.id]));
  const fallback = byName.get('Uncategorized') ?? null;
  const rules = ruleStore.newestFirst();
  const { categorize } = dataFor(db).transactions;
  const txns = categorize.notPicked();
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
      categorize.set(categoryId, source, t.transaction_id);
      changed++;
    }
  }
  // Rules can also say which sinking fund pays for what they catch.
  assignFunds(db);
  return changed;
}

// The text a "remember this" rule should match for a transaction.
export function rulePatternFor(txn) {
  return (txn.merchant_name || txn.name || '').trim();
}

// Turn what the app sent into a clean rule: trimmed text, a category, an
// optional amount range, and whether it re-sorts past transactions.
export function ruleFields(body, existing = {}, today = todayIso()) {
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
function sameRuleId(db, f, exceptId = 0) {
  return dataFor(db).categories.rules.sameAs(f.pattern, exceptId, f.min_amount, f.max_amount);
}

// Add a rule, or point an existing rule with the same text at the new category.
// Either way it becomes the newest rule, so it wins over older ones.
export function saveRule(db, pattern, categoryId, options = {}) {
  const f = typeof pattern === 'object' ? pattern : ruleFields({ pattern, category_id: categoryId, ...options });
  const { rules } = dataFor(db).categories;
  const old = sameRuleId(db, f);
  if (old) rules.remove(old);
  return rules.insert(f.pattern, f.category_id, f.min_amount, f.max_amount, f.starts_on, f.fund_id ?? null);
}

// Update a rule in place (keeping its place in line), dropping any other rule
// it now duplicates.
export function updateRule(db, id, f) {
  const { rules } = dataFor(db).categories;
  const clash = sameRuleId(db, f, id);
  if (clash) rules.remove(clash);
  rules.update(f.pattern, f.category_id, f.min_amount, f.max_amount, f.starts_on, f.fund_id ?? null, id);
}

// "Also change ones I picked by hand": hand them back to the rules, but only
// the ones this rule catches.
export function releaseHandPicked(db, rule) {
  const { categorize } = dataFor(db).transactions;
  const picked = categorize.pickedByHand().filter((t) => ruleMatches(rule, t));
  for (const t of picked) categorize.release(t.transaction_id);
  return picked.length;
}

// Every rule with how many transactions it currently sorts (the newest
// matching rule wins, and categories you picked by hand don't count).
export function rulesWithCounts(db) {
  const rules = dataFor(db).categories.rules.withCategoryNewestFirst();
  const counts = new Map(rules.map((r) => [r.id, 0]));
  const txns = db
    .prepare(
      `SELECT date, amount, name, merchant_name FROM transactions
    WHERE category_source IS NULL OR category_source != 'user'`,
    )
    .all();
  for (const t of txns) {
    const rule = matchRule(rules, t);
    if (rule) counts.set(rule.id, counts.get(rule.id) + 1);
  }
  return rules.map((r) => ({ ...r, matches: counts.get(r.id) }));
}

// What a rule would catch, before saving it: how many past transactions it
// would sort (none if it only looks forward), how many of those you picked by
// hand (left alone unless you say so), and a few example merchants.
export function previewRule(db, query = {}, today = undefined) {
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
  const all = db
    .prepare(`SELECT transaction_id, date, amount, name, merchant_name, category_source FROM transactions`)
    .all()
    .filter((t) => ruleMatches({ ...f, starts_on: null }, t));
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
export function ruleSuggestions(db) {
  const rules = dataFor(db).categories.rules.newestFirst();
  const picks = db
    .prepare(
      `SELECT t.date, t.amount, t.name, t.merchant_name, t.category_id, c.name AS category
    FROM transactions t JOIN categories c ON c.id = t.category_id WHERE t.category_source = 'user'`,
    )
    .all();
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

const getCategory = (db, id) => dataFor(db).categories.read.byId(Number(id));

function checkCategory({ name, kind }) {
  if (typeof name !== 'string' || !name.trim()) throw badRequest('name is required');
  if (!CATEGORY_KINDS.includes(kind)) throw badRequest(`kind must be one of ${CATEGORY_KINDS.join(', ')}`);
}

export function listCategories(db) {
  return dataFor(db).categories.read.all();
}

export function createCategory(db, { name, kind = 'expense', monthly_budget: budget = 0 } = {}) {
  checkCategory({ name, kind });
  const { edit } = dataFor(db).categories;
  const max = edit.maxSortOrder();
  const id = edit.insert(name.trim(), kind, Number(budget) || 0, max + 1);
  return getCategory(db, id);
}

// Only name, kind, monthly_budget and sort_order can change.
export function updateCategory(db, id, body = {}) {
  const cat = getCategory(db, id);
  if (!cat) throw notFound();
  const next = { ...cat };
  for (const key of ['name', 'kind', 'monthly_budget', 'sort_order']) {
    if (body[key] !== undefined) next[key] = body[key];
  }
  checkCategory(next);
  dataFor(db).categories.edit.update(
    next.name.trim(),
    next.kind,
    Number(next.monthly_budget) || 0,
    Number(next.sort_order) || 0,
    cat.id,
  );
  return getCategory(db, cat.id);
}

// Its transactions go back to automatic sorting, and split parts in it move
// to Uncategorized. All or nothing.
export function deleteCategory(db, id) {
  const cat = getCategory(db, id);
  if (!cat) throw notFound();
  if (cat.name === 'Uncategorized') throw badRequest('Uncategorized cannot be deleted');
  transaction(db, () => {
    dataFor(db).categories.edit.remove(cat.id);
    dataFor(db).transactions.categorize.releaseUncategorized();
    dataFor(db).transactions.categorize.splitsToUncategorized();
    categorizeAll(db);
  });
  return cat.id;
}
