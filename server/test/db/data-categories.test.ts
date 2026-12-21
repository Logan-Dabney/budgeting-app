import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildStores } from '../wiring.ts';

function setup() {
  const db = openDatabase(':memory:');
  const categoryId = (name: string) => db.prepare('SELECT id FROM categories WHERE name = ?').get(name)?.id as number;
  const rule = (id: number) => db.prepare('SELECT * FROM rules WHERE id = ?').get(id);
  const stores = buildStores(db);
  return {
    db,
    stores,
    categories: stores.categories,
    rules: stores.rules,
    monthBudgets: stores.monthBudgets,
    reports: stores.reports,
    categoryId,
    rule,
  };
}

test('opening a database seeds the default categories once, in order', () => {
  const { db, categories } = setup();
  const names = db
    .prepare('SELECT name, sort_order FROM categories ORDER BY id')
    .all()
    .map((c) => [c.name, c.sort_order]);
  assert.equal(names.length, 13);
  assert.deepEqual(names[0], ['Income', 0]);
  assert.deepEqual(names[12], ['Transfers', 12]);
  assert.equal(categories.countCategories(), 13);
  categories.insertCategory({ name: 'Pets', kind: 'expense', monthly_budget: 0, sort_order: 13 });
  assert.equal(categories.countCategories(), 14);
  assert.equal(db.prepare("SELECT kind FROM categories WHERE name = 'Pets'").get()?.kind, 'expense');
});

test('category lookups and edits: add, change, list in order, delete', () => {
  const { db, categories, categoryId } = setup();
  assert.equal(categories.getMaxSortOrder(), 12);
  const id = categories.insertCategory({ name: 'Pets', kind: 'expense', monthly_budget: 50, sort_order: 13 });
  assert.equal(categories.hasCategory(id), true);
  assert.equal(categories.hasCategory(9999), false);
  assert.deepEqual(
    { ...categories.getCategoryById(id) },
    { id, name: 'Pets', kind: 'expense', monthly_budget: 50, sort_order: 13, rollover_since: null },
  );
  assert.equal(categories.getCategoryById(9999), undefined);

  categories.updateCategory({
    id,
    name: 'Pet care',
    kind: 'expense',
    monthly_budget: 75,
    sort_order: 0,
    rollover_since: '2026-11',
  });
  assert.deepEqual(
    { ...db.prepare('SELECT name, monthly_budget, sort_order, rollover_since FROM categories WHERE id = ?').get(id) },
    { name: 'Pet care', monthly_budget: 75, sort_order: 0, rollover_since: '2026-11' },
  );
  // sort_order first, then name: Income and Pet care both have 0.
  assert.deepEqual(
    categories
      .getCategoriesInDisplayOrder()
      .slice(0, 2)
      .map((c) => c.name),
    ['Income', 'Pet care'],
  );
  assert.equal(categories.getCategoryNamesInDisplayOrder().find((c) => c.name === 'Pet care')?.id, id);

  db.prepare("INSERT INTO rules (pattern, category_id) VALUES ('Chewy', ?)").run(id);
  categories.deleteCategory(id);
  assert.equal(categories.getCategoryById(id), undefined);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rules').get()?.n, 0, 'its rules go with it');
  assert.equal(categories.getMaxSortOrder(), 12);
  assert.ok(categoryId('Groceries'));
});

test('rules: add, find the same one, update, point at a fund, list, remove', () => {
  const { db, rules, reports, categoryId, rule } = setup();
  const groceries = categoryId('Groceries');
  const fund = Number(db.prepare("INSERT INTO funds (name) VALUES ('Car')").run().lastInsertRowid);

  const a = rules.insertRule({
    pattern: 'Costco',
    category_id: groceries,
    min_amount: null,
    max_amount: null,
    starts_on: null,
    fund_id: null,
  });
  const b = rules.insertRule({
    pattern: 'Shell',
    category_id: categoryId('Transportation'),
    min_amount: 10,
    max_amount: 100,
    starts_on: '2026-12-01',
    fund_id: fund,
  });
  const saved = rule(b);
  assert.ok(saved);
  assert.deepEqual(
    [saved.pattern, saved.category_id, saved.min_amount, saved.max_amount, saved.starts_on, saved.fund_id],
    ['Shell', categoryId('Transportation'), 10, 100, '2026-12-01', fund],
  );
  assert.equal(rules.getRuleById(a)?.pattern, 'Costco');
  assert.equal(rules.getRuleById(9999), undefined);

  // Same words in any case, the same amount range and the same kind; never the rule itself. Only
  // the ones a rule covers (starting on or after its start day, or all when it has none), unless
  // anyStart.
  const plain = { min_amount: null, max_amount: null, category_id: groceries, starts_on: null };
  const same = (r: Parameters<typeof rules.getSameRulesNewestFirst>[0], options = {}) =>
    rules.getSameRulesNewestFirst(r, options).map((x) => x.id);
  const shell = { ...plain, pattern: 'shell', min_amount: 10, max_amount: 100 };
  assert.deepEqual(same({ ...plain, pattern: 'COSTCO' }), [a]);
  assert.deepEqual(same({ ...plain, pattern: 'costco' }, { exceptId: a }), []);
  assert.deepEqual(same(shell), [b]);
  assert.deepEqual(same({ ...shell, starts_on: '2026-12-01' }), [b]);
  assert.deepEqual(same({ ...shell, starts_on: '2026-12-02' }), [], 'it starts earlier, so it stays under');
  assert.deepEqual(same({ ...shell, starts_on: '2026-12-02' }, { anyStart: true }), [b]);
  assert.deepEqual(same({ ...plain, pattern: 'Costco', starts_on: '2026-12-01' }), []);
  assert.deepEqual(same({ ...plain, pattern: 'Costco', starts_on: '2026-12-01' }, { anyStart: true }), [a]);
  assert.deepEqual(same({ ...plain, pattern: 'shell' }), []);
  assert.equal(rules.getPlainRuleForPattern('COSTCO', { fundOnly: false })?.id, a);
  assert.equal(rules.getPlainRuleForPattern('shell', { fundOnly: false }), undefined);
  // A fund-only rule for the same words is a rule of its own kind.
  assert.deepEqual(same({ ...plain, pattern: 'Costco', category_id: null }), []);
  assert.equal(rules.getPlainRuleForPattern('Costco', { fundOnly: true }), undefined);
  const fundOnly = rules.insertRule({ ...plain, pattern: 'Costco', category_id: null, fund_id: fund });
  assert.deepEqual(same({ ...plain, pattern: 'costco', category_id: null }), [fundOnly]);
  assert.deepEqual(same({ ...plain, pattern: 'costco' }), [a]);
  assert.equal(rules.getPlainRuleForPattern('COSTCO', { fundOnly: true })?.id, fundOnly);
  assert.equal(rules.getPlainRuleForPattern('COSTCO', { fundOnly: false })?.id, a);
  rules.deleteRule(fundOnly);
  // A newer rule for the same words on top of an older one: newest first, and the plain rule
  // for the words is the newest.
  const layer = rules.insertRule({ ...plain, pattern: 'Costco', starts_on: '2026-12-04', fund_id: null });
  assert.deepEqual(same({ ...plain, pattern: 'costco' }), [layer, a]);
  assert.equal(rules.getPlainRuleForPattern('costco', { fundOnly: false })?.id, layer);
  rules.deleteRule(layer);

  assert.deepEqual(
    rules.getRulesNewestFirst().map((r) => r.id),
    [b, a],
  );
  assert.deepEqual(
    rules.getRulesNewestFirst({ onlyWithFund: true }).map((r) => r.id),
    [b],
  );
  assert.deepEqual(
    reports.rules.getRulesWithCategoryNewestFirst().map((r) => [r.id, r.category]),
    [
      [b, 'Transportation'],
      [a, 'Groceries'],
    ],
  );

  rules.setRuleFund(a, fund);
  assert.equal(rule(a)?.fund_id, fund);
  rules.updateRule(a, {
    pattern: 'Costco Gas',
    category_id: categoryId('Transportation'),
    min_amount: 5,
    max_amount: null,
    starts_on: '2026-11-01',
    fund_id: null,
  });
  assert.deepEqual(
    {
      ...db
        .prepare('SELECT pattern, category_id, min_amount, max_amount, starts_on, fund_id FROM rules WHERE id = ?')
        .get(a),
    },
    {
      pattern: 'Costco Gas',
      category_id: categoryId('Transportation'),
      min_amount: 5,
      max_amount: null,
      starts_on: '2026-11-01',
      fund_id: null,
    },
  );

  rules.deleteRule(a);
  assert.equal(rule(a), undefined);
  assert.deepEqual(
    rules.getRulesNewestFirst().map((r) => r.id),
    [b],
  );
});

test('month budgets: set, replace, read, lower', () => {
  const { db, categories, monthBudgets, categoryId } = setup();
  const groceries = categoryId('Groceries');
  db.prepare('UPDATE categories SET monthly_budget = 400 WHERE id = ?').run(groceries);
  const amount = () =>
    db.prepare("SELECT amount FROM month_budgets WHERE month = '2026-12' AND category_id = ?").get(groceries)?.amount;

  assert.equal(categories.getCategoryById(groceries)?.monthly_budget, 400);
  assert.equal(categories.getCategoryById(9999), undefined);
  assert.equal(monthBudgets.getMonthBudgetAmount('2026-12', groceries), undefined);

  monthBudgets.upsertMonthBudget('2026-12', groceries, 450);
  assert.equal(amount(), 450);
  monthBudgets.upsertMonthBudget('2026-12', groceries, 500);
  assert.equal(amount(), 500);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM month_budgets').get()?.n, 1);
  assert.equal(monthBudgets.getMonthBudgetAmount('2026-12', groceries), 500);

  monthBudgets.lowerMonthBudget('2026-12', groceries, 120);
  assert.equal(amount(), 380);
  monthBudgets.lowerMonthBudget('2027-01', groceries, 120);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM month_budgets').get()?.n, 1, 'lowering never adds a month');
});

test('categories: one by name, and names of one kind or all, in display order', () => {
  const { db, categories, categoryId } = setup();
  assert.equal(categories.getCategoryByName('Groceries')?.id, categoryId('Groceries'));
  assert.equal(categories.getCategoryByName('groceries'), undefined, 'names match exactly');
  assert.equal(categories.getCategoryByName('Nope'), undefined);

  db.prepare("UPDATE categories SET sort_order = 0 WHERE name = 'Travel'").run();
  const expense = categories.getCategoryNamesInDisplayOrder('expense');
  assert.deepEqual(
    expense.slice(0, 2).map((c) => c.name),
    ['Travel', 'Housing'],
  );
  assert.ok(expense.every((c) => categories.getCategoryById(c.id)?.kind === 'expense'));
  assert.equal(expense.length, 11);
  const all = categories.getCategoryNamesInDisplayOrder();
  assert.equal(all.length, 13);
  assert.deepEqual(
    all.slice(0, 2).map((c) => c.name),
    ['Income', 'Travel'],
  );
  assert.deepEqual(
    categories.getCategoryNamesInDisplayOrder('transfer').map((c) => ({ ...c })),
    [{ id: categoryId('Transfers'), name: 'Transfers' }],
  );
});

test('month budgets: each month and category is its own row', () => {
  const { monthBudgets, categoryId } = setup();
  const groceries = categoryId('Groceries');
  const dining = categoryId('Dining Out');
  monthBudgets.upsertMonthBudget('2026-12', groceries, 450);
  monthBudgets.upsertMonthBudget('2027-01', groceries, 300);
  monthBudgets.upsertMonthBudget('2026-12', dining, 80);
  assert.equal(monthBudgets.getMonthBudgetAmount('2026-12', groceries), 450);
  assert.equal(monthBudgets.getMonthBudgetAmount('2027-01', groceries), 300);
  assert.equal(monthBudgets.getMonthBudgetAmount('2026-12', dining), 80);
  monthBudgets.lowerMonthBudget('2026-12', dining, 30);
  assert.equal(monthBudgets.getMonthBudgetAmount('2026-12', dining), 50);
  assert.equal(monthBudgets.getMonthBudgetAmount('2026-12', groceries), 450, 'only that category');
});

test('setRuleFund and updateCategory write to the right row and column', () => {
  const { db, categories, rules, categoryId, rule } = setup();
  const insertFund = (name: string) =>
    Number(db.prepare('INSERT INTO funds (name) VALUES (?)').run(name).lastInsertRowid);
  insertFund('Spare 1');
  insertFund('Spare 2');
  const fund = insertFund('Car');
  const fields = { category_id: categoryId('Groceries'), min_amount: null, max_amount: null, starts_on: null };
  const a = rules.insertRule({ ...fields, pattern: 'A', fund_id: null });
  const b = rules.insertRule({ ...fields, pattern: 'B', fund_id: null });
  assert.notEqual(fund, b);
  rules.setRuleFund(b, fund);
  assert.equal(rule(b)?.fund_id, fund);
  assert.equal(rule(a)?.fund_id, null, 'only that rule');

  const id = categoryId('Travel');
  categories.updateCategory({
    id,
    name: 'Trips',
    kind: 'transfer',
    monthly_budget: 10,
    sort_order: 3,
    rollover_since: null,
  });
  assert.deepEqual(
    { ...categories.getCategoryById(id) },
    { id, name: 'Trips', kind: 'transfer', monthly_budget: 10, sort_order: 3, rollover_since: null },
  );
});
