// Budget rollover per category (issue #134): unspent budget carries into next month, and
// overspending comes out of it, from the month rollover was turned on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring } from '../wiring.ts';

function setUp() {
  const db = openDatabase(':memory:');
  db.exec(`INSERT INTO items (item_id, access_token_enc) VALUES ('i', 'x');
    INSERT INTO accounts (account_id, item_id, name, type) VALUES ('a', 'i', 'Checking', 'depository');`);
  const id = (name: string) => (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number }).id;
  const groceries = id('Groceries');
  let n = 0;
  // Positive amounts are money out, as Plaid sends them.
  const add = (date: string, amount: number, category = groceries, txnId = `t${++n}`) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, amount, category_id, category_source)
         VALUES (?, 'a', ?, 'Store', ?, ?, 'user')`,
      )
      .run(txnId, date, amount, category);
  db.prepare('UPDATE categories SET monthly_budget = 400 WHERE id = ?').run(groceries);
  const wiring = buildTestWiring(db);
  const row = (month: string, category = groceries) =>
    wiring.services.budgetService.getMonthSummary(month).categories.find((c) => c.id === category)!;
  const turnOn = (since: string | null, category = groceries) =>
    wiring.services.categoryService.updateCategory(category, { rollover_since: since }, { budgetFrom: '2026-12' });
  return { db, id, groceries, add, row, turnOn, ...wiring };
}

test('unspent and overspent budget chain from month to month', () => {
  const { add, row, turnOn } = setUp();
  turnOn('2026-09');
  add('2026-09-10', 300); // 100 under
  add('2026-10-10', 450); // 50 over: 100 - 50 = 50 carries on
  add('2026-11-10', 400);

  assert.deepEqual(
    ['2026-09', '2026-10', '2026-11', '2026-12'].map((m) => {
      const { carried, available, remaining } = row(m);
      return { carried, available, remaining };
    }),
    [
      { carried: 0, available: 400, remaining: 100 },
      { carried: 100, available: 500, remaining: 50 },
      { carried: 50, available: 450, remaining: 50 },
      { carried: 50, available: 450, remaining: 450 },
    ],
  );
  // Before rollover started the category is an everyday one.
  const august = row('2026-08');
  assert.equal(august.carried, undefined);
  assert.equal(august.available, 400);
  assert.equal(august.rollover_since, '2026-09');
});

test('overspending piles up as a negative carry', () => {
  const { add, row, turnOn } = setUp();
  turnOn('2026-09');
  add('2026-09-10', 500);
  add('2026-10-10', 450);
  assert.equal(row('2026-10').carried, -100);
  assert.equal(row('2026-11').carried, -150);
  assert.equal(row('2026-11').available, 250);
});

test('turning it on mid-year starts the chain then, and turning it off drops the carry', () => {
  const { add, row, turnOn } = setUp();
  add('2026-03-10', 50); // a big underspend long before: not pulled in
  add('2026-10-10', 300);
  turnOn('2026-10');
  assert.equal(row('2026-10').carried, 0);
  assert.equal(row('2026-11').carried, 100);

  turnOn(null);
  const nov = row('2026-11');
  assert.equal(nov.carried, undefined);
  assert.equal(nov.rollover_since, null);
  assert.equal(nov.available, 400);
});

test('editing an earlier month fixes every later one, budgets set for one month included', () => {
  const { db, groceries, add, row, turnOn, services } = setUp();
  turnOn('2026-09');
  add('2026-09-10', 300, groceries, 'sept');
  add('2026-10-10', 400);
  assert.equal(row('2026-11').carried, 100);

  db.prepare("UPDATE transactions SET amount = 350 WHERE transaction_id = 'sept'").run();
  assert.equal(row('2026-11').carried, 50);

  // October gets its own budget of 450: 50 more carries.
  services.budgetService.setMonthBudget('2026-10', groceries, 450);
  assert.equal(row('2026-11').carried, 100);

  // Hidden transactions don't count, as everywhere else.
  db.prepare("UPDATE transactions SET hidden = 1 WHERE transaction_id = 'sept'").run();
  assert.equal(row('2026-11').carried, 450);
});

test('spending paid from a sinking fund leaves the carry alone', () => {
  const { db, groceries, add, row, turnOn } = setUp();
  turnOn('2026-10');
  const fund = Number(db.prepare("INSERT INTO funds (name) VALUES ('Party')").run().lastInsertRowid);
  add('2026-10-10', 100);
  add('2026-10-12', 200, groceries, 'party');
  db.prepare("UPDATE transactions SET fund_id = ?, fund_source = 'user' WHERE transaction_id = 'party'").run(fund);
  assert.equal(row('2026-10').spent, 100);
  assert.equal(row('2026-11').carried, 300);
});

test('month totals: carried in, and what rollover categories keep', () => {
  const { id, add, turnOn, services } = setUp();
  turnOn('2026-10');
  add('2026-10-01', -3000, id('Income'));
  add('2026-10-10', 300); // keeps 100
  add('2026-10-11', 80, id('Dining Out'));
  add('2026-11-10', 520); // 400 + 100 carried, 20 over
  const oct = services.budgetService.getMonthSummary('2026-10');
  assert.deepEqual([oct.carried, oct.rolled_over, oct.leftover], [0, 100, 2620]);
  const nov = services.budgetService.getMonthSummary('2026-11');
  assert.deepEqual([nov.carried, nov.rolled_over], [100, -120]);
});

test("month end doesn't hand out a rollover category's unspent money", () => {
  const { id, add, turnOn, services } = setUp();
  turnOn('2026-10');
  add('2026-10-01', -3000, id('Income'));
  add('2026-10-10', 300);
  const plan = services.allocationService.suggestAllocations('2026-10', { today: '2026-11-02' });
  // 3000 - 300 spent - the 100 Groceries keeps.
  assert.equal(plan.leftover, 2600);
  assert.equal(
    plan.suggestions.reduce((sum, s) => sum + s.amount, 0),
    2600,
  );
});

test("raising a budget looks at each month's own budget, not the carry", () => {
  const { id, add, turnOn, services } = setUp();
  turnOn('2026-08');
  add('2026-08-10', 100); // 300 under, carried on
  for (const m of ['09', '10', '11']) {
    add(`2026-${m}-01`, -3000, id('Income'));
    add(`2026-${m}-10`, 450); // over the 400 budget each month, never over what's available
  }
  const plan = services.allocationService.suggestAllocations('2026-11', { today: '2026-12-02' });
  const raise = plan.suggestions.find((s) => s.type === 'raise_budget');
  assert.equal(raise?.label, 'Groceries budget');
  assert.equal(raise?.amount, 50);
});

test('raising a budget is suggested only after three months over in a row', () => {
  const { id, add, services } = setUp();
  const raise = () =>
    services.allocationService
      .suggestAllocations('2026-11', { today: '2026-12-02' })
      .suggestions.find((s) => s.type === 'raise_budget');
  add('2026-11-01', -3000, id('Income'));
  add('2026-09-10', 450);
  add('2026-10-10', 400); // on budget
  add('2026-11-10', 450);
  assert.equal(raise(), undefined, 'two of three');
  add('2026-10-11', 50);
  assert.equal(raise()?.reason, 'Over budget three months in a row, by about $50 on average.');
});

test('the monthly notification calls it left to plan when rollover categories keep some', () => {
  const { id, add, turnOn, services } = setUp();
  turnOn('2026-10');
  add('2026-10-01', -3000, id('Income'));
  add('2026-10-10', 300); // keeps 100
  const [alert] = services.monthlyReportService.createMonthlyReportAlert('2026-10', '2026-11-01');
  assert.match(alert!.body!, /with \$2,700 \(90%\) left over\. .*deas for your \$2,600 left to plan inside\./);
});

test('the budget alert counts against what is available', () => {
  const { add, turnOn, services } = setUp();
  turnOn('2026-10');
  add('2026-10-10', 200); // 200 carries: 600 available in November
  add('2026-11-05', 420); // over the 400 budget, 70% of what's available
  assert.deepEqual(
    services.alertService.checkAlerts('2026-11-06').filter((a) => a.kind === 'budget'),
    [],
  );
  add('2026-11-06', 130); // 550 of 600: past 90%
  const [alert] = services.alertService.checkAlerts('2026-11-07').filter((a) => a.kind === 'budget');
  assert.equal(alert?.title, 'Groceries is at 92% of its budget');
  assert.match(alert?.body ?? '', /\$550\.00 of \$600 spent/);
});

test('rollover_since is checked, and only spending categories roll over', () => {
  const { id, groceries, turnOn, services } = setUp();
  assert.throws(() => turnOn('2026-13'), { status: 400, message: /rollover_since/ });
  assert.throws(() => turnOn('soon'), { status: 400 });
  assert.throws(() => turnOn('2026-10', id('Income')), { status: 400, message: /spending/ });

  turnOn('2026-10');
  // Changing the kind away from spending turns it off.
  assert.equal(
    services.categoryService.updateCategory(groceries, { kind: 'transfer' }, { budgetFrom: '2026-12' }).rollover_since,
    null,
  );
});

test("changing the usual budget doesn't rewrite what earlier months carried", () => {
  const { db, groceries, add, row, turnOn, services } = setUp();
  turnOn('2026-06');
  services.budgetService.setMonthBudget('2026-08', groceries, 500);
  for (const m of ['06', '07', '08', '09', '10', '11']) add(`2026-${m}-10`, 400);
  assert.equal(row('2026-12').carried, 100);

  // Raised from December on, the way the Budget sheet's "future months too" does it.
  services.categoryService.updateCategory(groceries, { monthly_budget: 450 }, { budgetFrom: '2026-12' });
  services.budgetService.setMonthBudget('2026-12', groceries, 450);
  assert.equal(row('2026-12').carried, 100);
  assert.equal(row('2026-11').budget, 400);
  assert.equal(row('2026-08').budget, 500, 'a month with its own budget keeps it');
  assert.equal(row('2027-01').carried, 100 + 450, 'December spent nothing of its 450');
  // Only the months that had none were written.
  const written = db.prepare('SELECT COUNT(*) AS n FROM month_budgets WHERE category_id = ?').get(groceries) as {
    n: number;
  };
  assert.equal(written.n, 7); // August's own, then June, July, September to November, and December

  // A category that doesn't roll over keeps its earlier months too (issue #148), back to the first
  // transaction's month; months before any data follow the new budget.
  const dining = db.prepare("SELECT id FROM categories WHERE name = 'Dining Out'").get() as { id: number };
  services.categoryService.updateCategory(dining.id, { monthly_budget: 200 }, { budgetFrom: '2026-12' });
  const diningIn = (month: string) =>
    services.budgetService.getMonthSummary(month).categories.find((c) => c.id === dining.id)?.budget;
  assert.deepEqual(['2026-06', '2026-11', '2026-12', '2026-01'].map(diningIn), [0, 0, 200, 200]);
});

test("month end doesn't add back a rollover category's overspending, or call keeping money a shortfall", () => {
  const { id, add, turnOn, services } = setUp();
  turnOn('2026-10');
  add('2026-10-01', -1000, id('Income'));
  add('2026-10-10', 1100); // 700 over, more than came in
  const over = services.allocationService.suggestAllocations('2026-10', { today: '2026-11-02' });
  assert.equal(over.leftover, -100);
  assert.deepEqual(over.suggestions, []);
  assert.match(over.shortfall?.message ?? '', /spent more than you earned/);

  turnOn('2026-11');
  add('2026-11-01', -500, id('Income'));
  add('2026-11-10', 100); // 100 left over after Dining Out, while Groceries keeps 300
  add('2026-11-11', 300, id('Dining Out'));
  const kept = services.allocationService.suggestAllocations('2026-11', { today: '2026-12-02' });
  assert.equal(kept.leftover, -200);
  assert.equal(kept.shortfall?.amount, 0);
  assert.equal(
    kept.shortfall?.message,
    'Rollover categories are keeping $300 for next month, more than the $100 left over.',
  );

  // Income matched spending, with Groceries' unspent 400 kept: nothing left over, but no overspending.
  add('2026-12-01', -500, id('Income'));
  add('2026-12-11', 500, id('Dining Out'));
  const even = services.allocationService.suggestAllocations('2026-12', { today: '2027-01-02' });
  assert.equal(even.leftover, -400);
  assert.deepEqual(even.shortfall, {
    amount: 0,
    message: 'You spent about what you earned, so nothing was left over.',
  });

  // 40 cents more spent than earned, with Groceries' unspent 400 kept: trim about 40 cents, not $400.40.
  add('2027-01-01', -1000, id('Income'));
  add('2027-01-11', 1000.4, id('Dining Out'));
  const cents = services.allocationService.suggestAllocations('2027-01', { today: '2027-02-02' });
  assert.equal(cents.shortfall?.amount, 0.4);
  assert.doesNotMatch(cents.shortfall?.message ?? '', /\$400/);

  // Groceries keeps 400 of a month with 300 left over: it keeps more than was left over, not "all" of it.
  add('2027-02-01', -300, id('Income'));
  const more = services.allocationService.suggestAllocations('2027-02', { today: '2027-03-02' });
  assert.deepEqual(more.shortfall, {
    amount: 0,
    message: 'Rollover categories are keeping $400 for next month, more than the $300 left over.',
  });

  // 40 cents over with no income: an overrun that shows as "$0" isn't named.
  add('2027-03-11', 0.4, id('Dining Out'));
  const tiny = services.allocationService.suggestAllocations('2027-03', { today: '2027-04-02' });
  assert.equal(tiny.shortfall?.message, 'You spent more than you earned this month.');
});

test('a rollover category with no budget this month still alerts on what it carried in', () => {
  const { groceries, add, turnOn, services } = setUp();
  turnOn('2026-10');
  add('2026-10-10', 300); // 100 carries
  services.budgetService.setMonthBudget('2026-11', groceries, 0);
  add('2026-11-05', 95);
  const alerts = services.alertService.checkAlerts('2026-11-06').filter((a) => a.kind === 'budget');
  assert.equal(alerts[0]?.title, 'Groceries is at 95% of its budget');
});

// Month end's "raise budget": a raise lasts from the next month on, and Undo takes it all back.
function setUpOver() {
  const s = setUp();
  for (const m of ['08', '09', '10', '11']) {
    s.add(`2026-${m}-01`, -3000, s.id('Income'));
    s.add(`2026-${m}-10`, 450); // 50 over the 400 budget
  }
  const { allocationService } = s.services;
  const today = '2026-12-02';
  const find = (month = '2026-11') =>
    allocationService.suggestAllocations(month, { today }).suggestions.find((x) => x.type === 'raise_budget');
  const apply = (amount = 50, month = '2026-11') =>
    allocationService.applyAllocations(
      month,
      [{ type: 'raise_budget', target_id: s.groceries, label: 'Groceries budget', amount }],
      { today },
    );
  const setFromDecember = (amount: number) =>
    s.services.budgetService.setEveryMonthBudgets('2026-12', [{ category_id: s.groceries, amount }], { today });
  const budgets = () => ['2026-10', '2026-11', '2026-12', '2027-01'].map((m) => s.row(m).budget);
  return {
    ...s,
    setFromDecember,
    find,
    apply,
    budgets,
    undo: (month = '2026-11', on = today) => allocationService.undoAllocations(month, { today: on }),
  };
}

test('a raised budget lasts, earlier months keep theirs, and Undo puts it back', () => {
  const { find, apply, budgets, undo } = setUpOver();
  assert.equal(find()?.budget_now, 400);
  assert.equal(apply()[0].raised_to, 450);
  assert.deepEqual(budgets(), [400, 400, 450, 450]);
  undo();
  assert.deepEqual(budgets(), [400, 400, 400, 400]);
});

test('a month with a budget of its own keeps it through a raise and its Undo', () => {
  const { groceries, services, find, apply, budgets, undo } = setUpOver();
  services.budgetService.setMonthBudget('2026-12', groceries, 700); // a big December only
  assert.equal(find()?.budget_now, 400);
  apply();
  assert.deepEqual(budgets(), [400, 400, 700, 450]);
  undo();
  assert.deepEqual(budgets(), [400, 400, 700, 400]);
});

test('a budget raised since is raised only by what is still missing, or not at all', () => {
  const { find, setFromDecember, apply, budgets } = setUpOver();
  setFromDecember(420);
  assert.deepEqual([find()?.budget_now, find()?.amount], [420, 30]);
  assert.deepEqual([find('2026-10')?.budget_now, find('2026-10')?.amount], [420, 30]);
  // October planned late: it starts this month, so November keeps the budget it had.
  apply(30, '2026-10');
  assert.deepEqual(budgets(), [400, 400, 450, 450]);
  assert.equal(find(), undefined, 'November needs no more');
  setFromDecember(500);
  assert.equal(find(), undefined);
});

test('a raise is suggested when only the next month was cut', () => {
  const { groceries, services, find } = setUpOver();
  services.budgetService.setMonthBudget('2026-12', groceries, 300);
  assert.equal(find()?.amount, 50);
});

test('Undo leaves a budget you changed since the raise alone', () => {
  const { setFromDecember, apply, budgets, undo } = setUpOver();
  apply();
  setFromDecember(420);
  undo();
  assert.deepEqual(budgets(), [400, 400, 420, 420]);
});

test('Undo after a later change takes the raise off the months before it', () => {
  const { groceries, services, apply, budgets, undo } = setUpOver();
  apply();
  services.budgetService.setEveryMonthBudgets('2027-01', [{ category_id: groceries, amount: 500 }], {
    today: '2027-01-05',
  });
  undo('2026-11', '2027-01-05');
  assert.deepEqual(budgets(), [400, 400, 400, 500]);
});

test('Undo leaves a month alone that was already at the raised amount', () => {
  const { groceries, services, find, apply, budgets, undo } = setUpOver();
  services.budgetService.setMonthBudget('2026-12', groceries, 450);
  assert.equal(find()?.start_month_budget, 450);
  apply();
  assert.deepEqual(budgets(), [400, 400, 450, 450]);
  undo();
  assert.deepEqual(budgets(), [400, 400, 450, 400]);
  // And one before the raise starts, for a plan made late.
  services.budgetService.setMonthBudget('2026-11', groceries, 450);
  apply(50, '2026-10');
  undo('2026-10');
  assert.deepEqual(budgets(), [400, 450, 450, 400]);
});

test('Undo leaves alone what you set, and a raise after it, when that is the raised amount again', () => {
  const { setFromDecember, apply, budgets, undo } = setUpOver();
  apply();
  setFromDecember(420);
  apply(30, '2026-10');
  undo();
  assert.deepEqual(budgets(), [400, 400, 450, 450]);
  undo('2026-10');
  assert.deepEqual(budgets(), [400, 400, 420, 420]);
});

test('raises on top of each other come off in either order', () => {
  for (const order of [
    ['2026-11', '2026-12'],
    ['2026-12', '2026-11'],
  ]) {
    const { groceries, services, apply, budgets, undo } = setUpOver();
    apply();
    services.allocationService.applyAllocations(
      '2026-12',
      [{ type: 'raise_budget', target_id: groceries, amount: 20 }],
      { today: '2027-01-05' },
    );
    assert.deepEqual(budgets(), [400, 400, 450, 470]);
    undo(order[0], '2027-01-05');
    assert.deepEqual(budgets(), order[0] === '2026-11' ? [400, 400, 400, 420] : [400, 400, 450, 450]);
    undo(order[1], '2027-01-05');
    assert.deepEqual(budgets(), [400, 400, 400, 400]);
  }
});

test('Undo of a raise from before it lasted lowers only the month it raised', () => {
  const { db, groceries, services, budgets, undo } = setUpOver();
  db.prepare("INSERT INTO allocations (month, type, target_id, label, amount) VALUES ('2026-11', ?, ?, 'x', 50)").run(
    'raise_budget',
    groceries,
  );
  services.budgetService.setMonthBudget('2026-12', groceries, 450);
  undo();
  assert.deepEqual(budgets(), [400, 400, 400, 400]);
});

test('a raise leaves what a rollover category carried in alone', () => {
  const { turnOn, row, apply } = setUpOver();
  turnOn('2026-10');
  const before = row('2026-12').carried;
  apply();
  assert.equal(row('2026-12').carried, before);
});

test('Undo works after the raised category was deleted, and a failed plan raises nothing', () => {
  const { groceries, services, apply, budgets, undo, row } = setUpOver();
  assert.throws(() =>
    services.allocationService.applyAllocations(
      '2026-11',
      [
        { type: 'raise_budget', target_id: groceries, amount: 50 },
        { type: 'raise_budget', target_id: 9999, amount: 50 },
      ],
      { today: '2026-12-02' },
    ),
  );
  assert.deepEqual(budgets(), [400, 400, 400, 400]);
  apply();
  services.categoryService.deleteCategory(groceries);
  undo();
  assert.equal(row('2026-12'), undefined);
});
