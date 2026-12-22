// The Budget screen's helpers: where this month is heading (the on-track line), and budgets
// suggested from past spending, set for every month in one go.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring } from '../wiring.ts';
import { roundToStep } from '../../src/utils/money.ts';
import { BudgetService } from '../../src/domains/budget/budget-service.ts';
import type { IMonthBudgetStore } from '../../src/db/interfaces/month-budget-store.ts';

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
  const s = services.budgetService.setEveryMonthBudgets(
    '2026-11',
    [
      { category_id: groceries, amount: 275 },
      { category_id: rent, amount: 1700 },
    ],
    { today: '2026-11-15' },
  );
  assert.equal(s.categories.find((c) => c.id === groceries)?.budget, 275);
  const later = services.budgetService.getMonthSummary('2027-02');
  assert.equal(later.categories.find((c) => c.id === rent)?.budget, 1700);

  const budgetOf = (id: number) =>
    (db.prepare('SELECT monthly_budget FROM categories WHERE id = ?').get(id) as { monthly_budget: number })
      .monthly_budget;
  // An unknown category undoes the whole list.
  assert.throws(
    () =>
      services.budgetService.setEveryMonthBudgets(
        '2026-11',
        [
          { category_id: groceries, amount: 999 },
          { category_id: 99999, amount: 1 },
        ],
        { today: '2026-11-15' },
      ),
    { status: 404 },
  );
  assert.equal(budgetOf(groceries), 275);
  for (const bad of [[], [{ category_id: groceries, amount: -1 }], [{ category_id: 'x', amount: 1 }], null]) {
    assert.throws(() => services.budgetService.setEveryMonthBudgets('2026-11', bad, { today: '2026-11-15' }), {
      status: 400,
    });
  }
});

// Rent on the 10th and pay on the 25th, July to October, and nothing else: $1,300 should be left
// in November however far along the month's rent and paycheck are.
function rentAndPay() {
  const s = setup();
  for (const m of ['2026-07', '2026-08', '2026-09', '2026-10']) {
    s.add(`${m}-10`, 'Rent', 1700, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_RENT');
    s.add(`${m}-25`, 'Paycheck', -3000, 'INCOME');
  }
  const pending = (id: string, date: string, name: string, amount: number, primary: string) =>
    s.db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, amount, plaid_category_primary, pending)
          VALUES (?, 'a', ?, ?, ?, ?, 1)`,
      )
      .run(id, date, name, amount, primary);
  const projectionOn = (today: string) => {
    const { services } = buildTestWiring(s.db);
    services.ruleService.categorizeAllTransactions();
    const p = services.budgetService.getMonthSummary('2026-11', { today }).projected;
    assert.ok(p);
    return p;
  };
  return { ...s, pending, projectionOn };
}

test('on track: a bill or paycheck still pending counts once, as paid', () => {
  const r = rentAndPay();
  r.pending('rent-p', '2026-11-10', 'Rent', 1700, 'RENT_AND_UTILITIES');
  const p = r.projectionOn('2026-11-10');
  assert.deepEqual([p.spent_so_far, p.bills_due, p.everyday_spending, p.leftover], [1700, 0, 0, 1300]);

  r.pending('pay-p', '2026-11-25', 'Paycheck', -3000, 'INCOME');
  const q = r.projectionOn('2026-11-25');
  assert.deepEqual([q.income_so_far, q.income_expected, q.leftover], [3000, 0, 1300]);
});

test('on track: a bill that is late this month still counts as due', () => {
  const p = rentAndPay().projectionOn('2026-11-12');
  assert.deepEqual([p.bills_due, p.income_expected, p.leftover], [1700, 3000, 1300]);
});

test('suggested budgets: a quiet month after the first transaction still counts', () => {
  const { add, db } = setup();
  add('2026-08-04', 'Grocer', 300, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  add('2026-10-04', 'Grocer', 300, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  const { services } = buildTestWiring(db);
  services.ruleService.categorizeAllTransactions();
  // August, September (nothing) and October.
  const r = services.budgetService.getSuggestedBudgets('2026-11-15', 3);
  assert.equal(r.months, 3);
  assert.equal(r.categories.find((c) => c.name === 'Groceries')?.suggested, 200);
});

// Issue #148: a new every-month budget leaves earlier months as they were.
test('setting every-month budgets: earlier months keep the budget and the left or over they had', () => {
  const { services, categoryId, db } = history();
  const groceries = categoryId('Groceries');
  const rent = categoryId('Housing');
  db.prepare('UPDATE categories SET monthly_budget = 250 WHERE id = ?').run(groceries);
  services.budgetService.setMonthBudget('2026-09', groceries, 300); // September has its own
  const row = (month: string, id: number) =>
    services.budgetService.getMonthSummary(month).categories.find((c) => c.id === id)!;
  const before = ['2026-07', '2026-08', '2026-09', '2026-10'].map((m) => row(m, groceries));

  services.budgetService.setEveryMonthBudgets(
    '2026-11',
    [
      { category_id: groceries, amount: 400 },
      { category_id: rent, amount: 1700 },
    ],
    { today: '2026-11-15' },
  );
  const after = ['2026-07', '2026-08', '2026-09', '2026-10'].map((m) => row(m, groceries));
  assert.deepEqual(after, before);
  assert.equal(row('2026-09', groceries).budget, 300, 'a month with its own budget keeps it');
  assert.equal(row('2026-11', groceries).budget, 400);
  assert.equal(row('2027-03', groceries).budget, 400);
  // Rent had no budget before: earlier months still have none, so October's rent isn't "under budget".
  assert.equal(row('2026-10', rent).budget, 0);
  assert.equal(row('2026-11', rent).budget, 1700);
  // Months before the first transaction (July) aren't written.
  const firstWritten = db.prepare('SELECT MIN(month) AS m FROM month_budgets WHERE category_id = ?').get(groceries) as {
    m: string;
  };
  assert.equal(firstWritten.m, '2026-07');

  // Changed again from December: November keeps 400, and earlier months still keep theirs.
  services.budgetService.setEveryMonthBudgets('2026-12', [{ category_id: groceries, amount: 500 }], {
    today: '2026-12-05',
  });
  assert.equal(row('2026-11', groceries).budget, 400);
  assert.equal(row('2026-10', groceries).budget, 250);
  assert.equal(row('2027-01', groceries).budget, 500);
});

test('setting every-month budgets: a write that fails part way undoes the earlier months written too', () => {
  const { categoryId, db } = history();
  const { stores, services } = buildTestWiring(db);
  const groceries = categoryId('Groceries');
  const rent = categoryId('Housing');
  // A month-budget store that fails on the second category's own month, after the first category
  // and its earlier months are written.
  const failing: IMonthBudgetStore = {
    getMonthBudgetAmount: (month, id) => stores.monthBudgets.getMonthBudgetAmount(month, id),
    insertMonthBudgetIfMissing: (month, id, amount) =>
      stores.monthBudgets.insertMonthBudgetIfMissing(month, id, amount),
    lowerMonthBudget: (month, id, amount) => stores.monthBudgets.lowerMonthBudget(month, id, amount),
    upsertMonthBudget: (month, id, amount) => {
      if (id === rent) throw new Error('disk full');
      stores.monthBudgets.upsertMonthBudget(month, id, amount);
    },
  };
  const budgetService = new BudgetService({
    budgetReport: stores.reports.budget,
    fundReport: stores.reports.funds,
    monthBudgetStore: failing,
    readonlyHistoryLoadService: services.historyLoadService,
    categoryService: services.categoryService,
    forecastService: services.forecastService,
    transactionRunner: stores.transactionRunner,
  });
  assert.throws(
    () =>
      budgetService.setEveryMonthBudgets(
        '2026-11',
        [
          { category_id: groceries, amount: 400 },
          { category_id: rent, amount: 1700 },
        ],
        { today: '2026-11-15' },
      ),
    /disk full/,
  );
  const count = (db.prepare('SELECT COUNT(*) AS n FROM month_budgets').get() as { n: number }).n;
  assert.equal(count, 0);
  const budgets = db
    .prepare('SELECT monthly_budget AS b FROM categories WHERE id IN (?, ?) ORDER BY id')
    .all(groceries, rent) as { b: number }[];
  assert.deepEqual(
    budgets.map((r) => r.b),
    [0, 0],
  );
});

test('setting every-month budgets: only spending categories', () => {
  const { services, categoryId } = history();
  assert.throws(
    () =>
      services.budgetService.setEveryMonthBudgets('2026-11', [{ category_id: categoryId('Income'), amount: 5 }], {
        today: '2026-11-15',
      }),
    { status: 400 },
  );
});

// PR #154 review: set from a later month, the months written down before it were out of reach of
// a change from this month (February at 500, then 600 from December, left January at 250). Set
// from an earlier month, it would rewrite the months between. So only this month can.
test('setting every-month budgets: only from this month', () => {
  const { services, categoryId, db } = history();
  const groceries = categoryId('Groceries');
  db.prepare('UPDATE categories SET monthly_budget = 250 WHERE id = ?').run(groceries);
  const today = '2026-12-04';
  for (const month of ['2027-02', '2026-11'])
    assert.throws(
      () => services.budgetService.setEveryMonthBudgets(month, [{ category_id: groceries, amount: 500 }], { today }),
      { status: 400 },
    );
  services.budgetService.setEveryMonthBudgets('2026-12', [{ category_id: groceries, amount: 600 }], { today });
  const budgetIn = (month: string) =>
    services.budgetService.getMonthSummary(month).categories.find((c) => c.id === groceries)?.budget;
  assert.deepEqual(['2026-11', '2026-12', '2027-01', '2027-02'].map(budgetIn), [250, 600, 600, 600]);
});

test('on track: a pending charge at the bill’s merchant for a different amount is not the bill', () => {
  const r = rentAndPay();
  r.pending('big', '2026-11-05', 'Rent', 600, 'RENT_AND_UTILITIES');
  const p = r.projectionOn('2026-11-05');
  assert.deepEqual([p.spent_so_far, p.bills_due], [600, 1700]);
});

test('on track: last month’s rent still pending is the bill, not everyday spending', () => {
  const r = rentAndPay();
  r.pending('late', '2026-10-30', 'Rent', 1700, 'RENT_AND_UTILITIES');
  const p = r.projectionOn('2026-11-05');
  assert.equal(p.everyday_spending, 0);
});
