import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, createData } from '../../src/db/index.ts';

function setup() {
  const db = openDatabase(':memory:');
  const categoryId = (name: string) => db.prepare('SELECT id FROM categories WHERE name = ?').get(name).id as number;
  const rule = (id: number) => db.prepare('SELECT * FROM rules WHERE id = ?').get(id);
  return { db, data: createData(db).categories, categoryId, rule };
}

test('opening a database seeds the default categories once, in order', () => {
  const { db, data } = setup();
  const names = db
    .prepare('SELECT name, sort_order FROM categories ORDER BY id')
    .all()
    .map((c) => [c.name, c.sort_order]);
  assert.equal(names.length, 13);
  assert.deepEqual(names[0], ['Income', 0]);
  assert.deepEqual(names[12], ['Transfers', 12]);
  assert.equal(data.seed.count(), 13);
  data.seed.insert('Pets', 'expense', 13);
  assert.equal(data.seed.count(), 14);
  assert.equal(db.prepare("SELECT kind FROM categories WHERE name = 'Pets'").get().kind, 'expense');
});

test('category lookups and edits: add, change, list in order, delete', () => {
  const { db, data, categoryId } = setup();
  assert.equal(data.edit.maxSortOrder(), 12);
  const id = data.edit.insert('Pets', 'expense', 50, 13);
  assert.equal(data.read.exists(id), true);
  assert.equal(data.read.exists(9999), false);
  assert.deepEqual(
    { ...data.read.byId(id) },
    { id, name: 'Pets', kind: 'expense', monthly_budget: 50, sort_order: 13 },
  );
  assert.equal(data.read.byId(9999), undefined);

  data.edit.update('Pet care', 'expense', 75, 0, id);
  assert.deepEqual(
    { ...db.prepare('SELECT name, monthly_budget, sort_order FROM categories WHERE id = ?').get(id) },
    { name: 'Pet care', monthly_budget: 75, sort_order: 0 },
  );
  // sort_order first, then name: Income and Pet care both have 0.
  assert.deepEqual(
    data.read
      .all()
      .slice(0, 2)
      .map((c) => c.name),
    ['Income', 'Pet care'],
  );
  assert.equal(data.read.names().find((c) => c.name === 'Pet care').id, id);

  db.prepare("INSERT INTO rules (pattern, category_id) VALUES ('Chewy', ?)").run(id);
  data.edit.remove(id);
  assert.equal(data.read.byId(id), undefined);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rules').get().n, 0, 'its rules go with it');
  assert.equal(data.edit.maxSortOrder(), 12);
  assert.ok(categoryId('Groceries'));
});

test('rules: add, find the same one, update, point at a fund, list, remove', () => {
  const { db, data, categoryId, rule } = setup();
  const groceries = categoryId('Groceries');
  const fund = Number(db.prepare("INSERT INTO funds (name) VALUES ('Car')").run().lastInsertRowid);

  const a = data.rules.insert('Costco', groceries, null, null, null, null);
  const b = data.rules.insert('Shell', categoryId('Transportation'), 10, 100, '2026-12-01', fund);
  const saved = rule(b);
  assert.deepEqual(
    [saved.pattern, saved.category_id, saved.min_amount, saved.max_amount, saved.starts_on, saved.fund_id],
    ['Shell', categoryId('Transportation'), 10, 100, '2026-12-01', fund],
  );
  assert.equal(data.rules.byId(a).pattern, 'Costco');
  assert.equal(data.rules.byId(9999), undefined);

  // Same words in any case and the same amount range; never the rule itself.
  assert.equal(data.rules.sameAs('COSTCO', 0, null, null), a);
  assert.equal(data.rules.sameAs('costco', a, null, null), undefined);
  assert.equal(data.rules.sameAs('shell', 0, 10, 100), b);
  assert.equal(data.rules.sameAs('shell', 0, null, null), undefined);
  assert.equal(data.rules.plainFor('COSTCO').id, a);
  assert.equal(data.rules.plainFor('shell'), undefined);

  assert.deepEqual(
    data.rules.newestFirst().map((r) => r.id),
    [b, a],
  );
  assert.deepEqual(
    data.rules.withFundNewestFirst().map((r) => r.id),
    [b],
  );
  assert.deepEqual(
    data.rules.withCategoryNewestFirst().map((r) => [r.id, r.category]),
    [
      [b, 'Transportation'],
      [a, 'Groceries'],
    ],
  );

  data.rules.setFund(fund, a);
  assert.equal(rule(a).fund_id, fund);
  data.rules.update('Costco Gas', categoryId('Transportation'), 5, null, '2026-11-01', null, a);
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

  data.rules.remove(a);
  assert.equal(rule(a), undefined);
  assert.deepEqual(
    data.rules.newestFirst().map((r) => r.id),
    [b],
  );
});

test('month budgets: set, replace, read, lower', () => {
  const { db, data, categoryId } = setup();
  const groceries = categoryId('Groceries');
  db.prepare('UPDATE categories SET monthly_budget = 400 WHERE id = ?').run(groceries);
  const amount = () =>
    db.prepare("SELECT amount FROM month_budgets WHERE month = '2026-12' AND category_id = ?").get(groceries)?.amount;

  assert.deepEqual({ ...data.monthBudgets.usual(groceries) }, { monthly_budget: 400 });
  assert.equal(data.monthBudgets.usual(9999), undefined);
  assert.equal(data.monthBudgets.amount('2026-12', groceries), undefined);

  data.monthBudgets.set('2026-12', groceries, 450);
  assert.equal(amount(), 450);
  data.monthBudgets.set('2026-12', groceries, 500);
  assert.equal(amount(), 500);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM month_budgets').get().n, 1);
  assert.deepEqual({ ...data.monthBudgets.amount('2026-12', groceries) }, { amount: 500 });

  data.monthBudgets.lower(120, '2026-12', groceries);
  assert.equal(amount(), 380);
  data.monthBudgets.lower(120, '2027-01', groceries);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM month_budgets').get().n, 1, 'lowering never adds a month');
});

test('demo: budgets only where none is set, and the categories it looks up', () => {
  const { db, data, categoryId } = setup();
  const budget = (name: string) =>
    db.prepare('SELECT monthly_budget FROM categories WHERE name = ?').get(name).monthly_budget;
  data.demo.setBudget(400, 'Groceries');
  assert.equal(budget('Groceries'), 400);
  data.demo.setBudget(999, 'Groceries');
  assert.equal(budget('Groceries'), 400);

  assert.deepEqual({ ...data.demo.transportation() }, { id: categoryId('Transportation') });
  assert.deepEqual({ ...data.demo.entertainment() }, { id: categoryId('Entertainment') });
  assert.deepEqual({ ...data.demo.groceries() }, { id: categoryId('Groceries') });
  db.prepare("DELETE FROM categories WHERE name = 'Groceries'").run();
  assert.equal(data.demo.groceries(), undefined);
});
