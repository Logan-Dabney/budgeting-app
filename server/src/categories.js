// Turning Plaid's categories into a short list of budget categories, with the
// user's own rules and fixes taking priority.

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

export function seedDefaults(db) {
  const count = db.prepare('SELECT COUNT(*) AS n FROM categories').get().n;
  if (count === 0) {
    const ins = db.prepare('INSERT INTO categories (name, kind, sort_order) VALUES (?, ?, ?)');
    DEFAULT_CATEGORIES.forEach((c, i) => ins.run(c.name, c.kind, i));
  }
  const goals = db.prepare('SELECT COUNT(*) AS n FROM goals WHERE is_emergency_fund = 1').get().n;
  if (goals === 0) {
    db.prepare("INSERT INTO goals (name, is_emergency_fund) VALUES ('Emergency fund', 1)").run();
  }
}

export function plaidCategoryName(primary, detailed) {
  return DETAILED_MAP[detailed] || PRIMARY_MAP[primary] || 'Uncategorized';
}

// Rules are matched newest first, so a newer rule wins over an older one.
export function matchRule(rules, txn) {
  const text = `${txn.merchant_name || ''} ${txn.name || ''}`.toLowerCase();
  return rules.find((r) => text.includes(r.pattern.toLowerCase()));
}

// Re-categorize every transaction the user hasn't set by hand.
export function categorizeAll(db) {
  const byName = new Map(db.prepare('SELECT id, name FROM categories').all().map((c) => [c.name, c.id]));
  const fallback = byName.get('Uncategorized') ?? null;
  const rules = db.prepare('SELECT * FROM rules ORDER BY id DESC').all();
  const txns = db.prepare(`
    SELECT transaction_id, name, merchant_name, plaid_category_primary, plaid_category_detailed,
      category_id, category_source
    FROM transactions WHERE category_source IS NULL OR category_source != 'user'`).all();
  const update = db.prepare('UPDATE transactions SET category_id = ?, category_source = ? WHERE transaction_id = ?');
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
      update.run(categoryId, source, t.transaction_id);
      changed++;
    }
  }
  return changed;
}

// The text a "remember this" rule should match for a transaction.
export function rulePatternFor(txn) {
  return (txn.merchant_name || txn.name || '').trim();
}

// Add a rule, or point an existing rule with the same text at the new category.
// Either way it becomes the newest rule, so it wins over older ones.
export function saveRule(db, pattern, categoryId) {
  const text = String(pattern).trim();
  db.prepare('DELETE FROM rules WHERE lower(pattern) = lower(?)').run(text);
  const r = db.prepare('INSERT INTO rules (pattern, category_id) VALUES (?, ?)').run(text, Number(categoryId));
  return Number(r.lastInsertRowid);
}

// Every rule with how many transactions it currently sorts (the newest
// matching rule wins, and categories you picked by hand don't count).
export function rulesWithCounts(db) {
  const rules = db.prepare(`SELECT r.*, c.name AS category FROM rules r JOIN categories c ON c.id = r.category_id
    ORDER BY r.id DESC`).all();
  const counts = new Map(rules.map((r) => [r.id, 0]));
  const txns = db.prepare(`SELECT name, merchant_name FROM transactions
    WHERE category_source IS NULL OR category_source != 'user'`).all();
  for (const t of txns) {
    const rule = matchRule(rules, t);
    if (rule) counts.set(rule.id, counts.get(rule.id) + 1);
  }
  return rules.map((r) => ({ ...r, matches: counts.get(r.id) }));
}

// Which transactions a rule with this text would catch, before saving it.
export function previewRule(db, pattern) {
  const text = String(pattern || '').trim().toLowerCase();
  if (!text) return { matches: 0, examples: [] };
  const rows = db.prepare(`SELECT DISTINCT COALESCE(merchant_name, name) AS merchant, name, merchant_name FROM transactions`).all()
    .filter((t) => `${t.merchant_name || ''} ${t.name || ''}`.toLowerCase().includes(text));
  const matches = db.prepare(`SELECT COUNT(*) AS n FROM transactions
    WHERE instr(lower(COALESCE(merchant_name, '') || ' ' || name), ?) > 0`).get(text).n;
  return { matches, examples: [...new Set(rows.map((r) => r.merchant))].slice(0, 5) };
}

// Merchants you've moved to the same category by hand at least twice without
// a rule: good candidates for one.
export function ruleSuggestions(db) {
  const rules = db.prepare('SELECT * FROM rules ORDER BY id DESC').all();
  const picks = db.prepare(`SELECT t.name, t.merchant_name, t.category_id, c.name AS category
    FROM transactions t JOIN categories c ON c.id = t.category_id WHERE t.category_source = 'user'`).all();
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
