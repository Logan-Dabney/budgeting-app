// The Budget screen's helpers: where this month is heading (the on-track line), and budgets
// suggested from past spending, set for every month in one go.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring } from '../wiring.ts';
import { roundToStep } from '../../src/utils/money.ts';

function setup() {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO items (item_id, access_token_enc) VALUES ('i', 'x')");
  db.exec("INSERT INTO accounts (account_id, item_id, name) VALUES ('a', 'i', 'Checking')");
  let n = 0;
  const add = (date: string, name: string, amount: number, primary: string, detailed: string | null = null) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, amount, plaid_category_primary,
          plaid_category_detailed) VALUES (?, 'a', ?, ?, ?, ?, ?)`,
      )
      .run(`t${++n}`, date, name, amount, primary, detailed);
  const categoryId = (name: string) =>
    (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number }).id;
  return { db, add, categoryId };
}

// July to November: a paycheck on the 25th, rent on the 20th, and groceries that vary.
function history() {
  const s = setup();
  for (const [i, m] of ['2026-07', '2026-08', '2026-09', '2026-10'].entries()) {
    s.add(`${m}-25`, 'Paycheck', -3000, 'INCOME');
    s.add(`${m}-20`, 'Rent', 1700, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_RENT');
    s.add(`${m}-0${3 + i}`, 'Grocer', 200 + i * 37, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  }
  s.add('2026-11-03', 'Grocer', 120, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  const wiring = buildTestWiring(s.db);
  wiring.services.ruleService.categorizeAllTransactions();
  return { ...s, services: wiring.services };
}

test('on track: income and spending so far, plus paychecks still expected, minus bills due and everyday spending', () => {
  const { services } = history();
  const s = services.budgetService.getMonthSummary('2026-11', { today: '2026-11-15' });
  const p = s.projected;
  assert.ok(p);
  assert.equal(p.date, '2026-11-30');
  assert.equal(p.days_left, 15);
  assert.equal(p.income_so_far, 0);
  assert.equal(p.spent_so_far, 120);
  assert.equal(p.income_expected, 3000); // the 25th
  assert.equal(p.bills_due, 1700); // the 20th
  assert.ok(p.everyday_spending > 0);
  assert.equal(p.leftover, roundToStep(3000 - 120 - 1700 - p.everyday_spending, 10));
  assert.equal(p.leftover % 10, 0);
});

test('on track: only for today’s month, and not in its first four days', () => {
  const { services } = history();
  assert.equal(services.budgetService.getMonthSummary('2026-11', { today: '2026-11-04' }).projected, undefined);
  assert.ok(services.budgetService.getMonthSummary('2026-11', { today: '2026-11-05' }).projected);
  assert.equal(services.budgetService.getMonthSummary('2026-10', { today: '2026-11-15' }).projected, undefined);
  assert.equal(services.budgetService.getMonthSummary('2026-11').projected, undefined);
});

test('suggested budgets: the average of the last full months, rounded up to $5, spending categories only', () => {
  const { services, categoryId } = history();
  const r = services.budgetService.getSuggestedBudgets('2026-11-15', 3);
  assert.equal(r.months, 3);
  const groceries = r.categories.find((c) => c.category_id === categoryId('Groceries'));
  // Aug 237, Sep 274, Oct 311: an average of 274, rounded up to 275.
  assert.deepEqual(groceries && [groceries.average, groceries.suggested, groceries.budget], [274, 275, 0]);
  const rent = r.categories.find((c) => c.category_id === categoryId('Housing'));
  assert.equal(rent?.suggested, 1700);
  assert.ok(!r.categories.some((c) => c.name === 'Dining Out')); // no spending
  assert.ok(!r.categories.some((c) => c.name === 'Income')); // not an expense
});

test('suggested budgets: months before the first transaction are not averaged in', () => {
  const { add, db } = setup();
  add('2026-10-04', 'Grocer', 300, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  const { services } = buildTestWiring(db);
  services.ruleService.categorizeAllTransactions();
  const r = services.budgetService.getSuggestedBudgets('2026-11-15', 3);
  assert.equal(r.months, 1);
  assert.equal(r.categories.find((c) => c.name === 'Groceries')?.suggested, 300);
});

test('setting every-month budgets: all of them, for this month and the ones after, or none', () => {
  const { services, categoryId, db } = history();
  const groceries = categoryId('Groceries');
  const rent = categoryId('Housing');
  services.budgetService.setMonthBudget('2026-11', groceries, 50); // this month on its own
  const s = services.budgetService.setEveryMonthBudgets('2026-11', [
    { category_id: groceries, amount: 275 },
    { category_id: rent, amount: 1700 },
  ]);
  assert.equal(s.categories.find((c) => c.id === groceries)?.budget, 275);
  const later = services.budgetService.getMonthSummary('2027-02');
  assert.equal(later.categories.find((c) => c.id === rent)?.budget, 1700);

  const budgetOf = (id: number) =>
    (db.prepare('SELECT monthly_budget FROM categories WHERE id = ?').get(id) as { monthly_budget: number })
      .monthly_budget;
  // An unknown category undoes the whole list.
  assert.throws(
    () =>
      services.budgetService.setEveryMonthBudgets('2026-11', [
        { category_id: groceries, amount: 999 },
        { category_id: 99999, amount: 1 },
      ]),
    { status: 404 },
  );
  assert.equal(budgetOf(groceries), 275);
  for (const bad of [[], [{ category_id: groceries, amount: -1 }], [{ category_id: 'x', amount: 1 }], null]) {
    assert.throws(() => services.budgetService.setEveryMonthBudgets('2026-11', bad), { status: 400 });
  }
});
