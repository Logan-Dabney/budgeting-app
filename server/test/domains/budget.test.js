import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring } from '../wiring.ts';
import { plaidCategoryName } from '../../src/domains/transactions/rule-service.ts';
import { shiftMonth } from '../../src/utils/dates.ts';

function setup() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('i', 'x', 'Bank')").run();
  db.prepare("INSERT INTO accounts (account_id, item_id, name) VALUES ('a', 'i', 'Checking')").run();
  let n = 0;
  const add = (date, name, amount, primary, detailed = null, merchant = null) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount,
      plaid_category_primary, plaid_category_detailed) VALUES (?, 'a', ?, ?, ?, ?, ?, ?)`,
      )
      .run(`t${++n}`, date, name, merchant, amount, primary, detailed);
  const cat = (name) => db.prepare('SELECT * FROM categories WHERE name = ?').get(name);
  const setBudget = (name, amount) =>
    db.prepare('UPDATE categories SET monthly_budget = ? WHERE name = ?').run(amount, name);
  return { db, add, cat, setBudget };
}

test('Plaid categories map to budget categories', () => {
  assert.equal(plaidCategoryName('FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES'), 'Groceries');
  assert.equal(plaidCategoryName('FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE'), 'Dining Out');
  assert.equal(plaidCategoryName('LOAN_PAYMENTS', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT'), 'Transfers');
  assert.equal(plaidCategoryName(null, null), 'Uncategorized');
});

test('rules beat Plaid, and hand-picked categories beat rules', () => {
  const { db, add, cat } = setup();
  add('2026-11-02', 'KROGER #123', 80, 'GENERAL_MERCHANDISE', null, 'Kroger');
  add('2026-11-03', 'Kroger fuel', 40, 'TRANSPORTATION', null, 'Kroger');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  const get = (id) =>
    db.prepare('SELECT category_id, category_source FROM transactions WHERE transaction_id = ?').get(id);
  assert.equal(get('t1').category_id, cat('Shopping').id);

  db.prepare("UPDATE transactions SET category_id = ?, category_source = 'user' WHERE transaction_id = 't2'").run(
    cat('Transportation').id,
  );
  db.prepare('INSERT INTO rules (pattern, category_id) VALUES (?, ?)').run('kroger', cat('Groceries').id);
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  assert.deepEqual({ ...get('t1') }, { category_id: cat('Groceries').id, category_source: 'rule' });
  assert.deepEqual({ ...get('t2') }, { category_id: cat('Transportation').id, category_source: 'user' });
});

test('month summary counts income and spending but not transfers', () => {
  const { db, add, setBudget } = setup();
  setBudget('Groceries', 400);
  add('2026-11-01', 'Paycheck', -3000, 'INCOME');
  add('2026-11-05', 'Groceries', 450, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  add('2026-11-06', 'Refund', -50, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  add('2026-11-07', 'Card payment', 900, 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT');
  add('2026-12-01', 'Next month', 99, 'FOOD_AND_DRINK');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  const s = buildTestWiring(db).services.budgetService.getMonthSummary('2026-11');
  assert.equal(s.income, 3000);
  assert.equal(s.spent, 400);
  assert.equal(s.leftover, 2600);
  const g = s.categories.find((c) => c.name === 'Groceries');
  assert.deepEqual([g.budget, g.spent, g.remaining], [400, 400, 0]);
});

test('suggestions: chronic overspend, emergency fund, dated goal, then invest and save', () => {
  const { db, add, setBudget, cat } = setup();
  setBudget('Dining Out', 200);
  for (const m of ['2026-09', '2026-10', '2026-11']) {
    add(`${m}-01`, 'Paycheck', -4000, 'INCOME');
    add(`${m}-10`, 'Restaurants', 300, 'FOOD_AND_DRINK');
    add(`${m}-12`, 'Rent', 1700, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_RENT');
  }
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  db.prepare("INSERT INTO goals (name, target_amount, target_date) VALUES ('Vacation', 1200, '2027-05-01')").run();

  const r = buildTestWiring(db).services.allocationService.suggestAllocations('2026-11', { today: '2026-12-01' });
  assert.equal(r.leftover, 2000);
  const byType = Object.fromEntries(r.suggestions.map((s) => [s.label, s]));

  assert.equal(byType['Dining Out budget'].amount, 100);
  // Emergency fund target = 3 x $2000/month = $6000; capped at half of what's left (1900 / 2).
  assert.equal(byType['Emergency fund'].amount, 950);
  // Vacation: $1200 over 6 months.
  assert.equal(byType['Vacation'].amount, 200);
  const total = r.suggestions.reduce((a, s) => a + s.amount, 0);
  assert.equal(total, 2000);
  assert.ok(byType['Invest (e.g. Robinhood)'].amount > 0);
  assert.ok(byType['Savings'].amount > 0);

  // Applying credits goals and raises next month's budget; undo reverses it.
  buildTestWiring(db).services.allocationService.applyAllocations('2026-11', r.suggestions, { today: '2026-12-01' });
  const ef = db.prepare('SELECT saved_amount FROM goals WHERE is_emergency_fund = 1').get();
  assert.equal(ef.saved_amount, 950);
  const dec = buildTestWiring(db)
    .services.budgetService.getMonthSummary(shiftMonth('2026-11', 1))
    .categories.find((c) => c.name === 'Dining Out');
  assert.equal(dec.budget, 300);
  assert.throws(
    () =>
      buildTestWiring(db).services.allocationService.applyAllocations('2026-11', r.suggestions, {
        today: '2026-12-01',
      }),
    /already applied/,
  );

  buildTestWiring(db).services.allocationService.undoAllocations('2026-11', { today: '2026-12-01' });
  assert.equal(db.prepare('SELECT saved_amount FROM goals WHERE is_emergency_fund = 1').get().saved_amount, 0);
  assert.equal(
    buildTestWiring(db)
      .services.budgetService.getMonthSummary('2026-12')
      .categories.find((c) => c.id === cat('Dining Out').id).budget,
    200,
  );
});

test('a month with more spending than income gets a shortfall, not suggestions', () => {
  const { db, add } = setup();
  add('2026-11-01', 'Paycheck', -1000, 'INCOME');
  add('2026-11-02', 'Laptop', 1500, 'GENERAL_MERCHANDISE');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  const r = buildTestWiring(db).services.allocationService.suggestAllocations('2026-11', { today: '2026-12-01' });
  assert.equal(r.suggestions.length, 0);
  assert.equal(r.shortfall.amount, 500);
  assert.equal(r.shortfall.message, 'You spent more than you earned. The biggest overruns were Shopping ($1,500).');
});

// Issue #150, finding 5: these months used to say "You spent more than you earned".
test('a month with nothing left over, or no transactions, is not called overspending', () => {
  const { db, add } = setup();
  add('2026-10-01', 'Paycheck', -1000, 'INCOME');
  add('2026-10-02', 'Laptop', 1000, 'GENERAL_MERCHANDISE');
  add('2026-11-01', 'Paycheck', -1000, 'INCOME');
  add('2026-11-02', 'Laptop', 999.6, 'GENERAL_MERCHANDISE');
  add('2026-12-01', 'Paycheck', -1000, 'INCOME');
  add('2026-12-02', 'Laptop', 1000.4, 'GENERAL_MERCHANDISE');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  const plan = (month) =>
    buildTestWiring(db).services.allocationService.suggestAllocations(month, { today: `${shiftMonth(month, 1)}-01` });

  const nothingLeft = { amount: 0, message: 'You spent about what you earned, so nothing was left over.' };
  assert.deepEqual(plan('2026-10').shortfall, nothingLeft);
  assert.deepEqual(plan('2026-11').shortfall, nothingLeft, '40 cents left over');
  assert.deepEqual(plan('2025-09').shortfall, { amount: 0, message: 'No income or spending was recorded this month.' });
  // Spending a sinking fund paid for is still spending.
  add('2025-08-12', 'Oil change', 80, 'TRANSPORTATION');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  const car = buildTestWiring(db).services.fundService.createFund({ name: 'Car', monthly_amount: 50 });
  buildTestWiring(db).services.fundService.setTransactionFund('t7', car);
  assert.deepEqual(plan('2025-08').shortfall, nothingLeft, 'only fund-paid spending');
  // 40 cents over is still overspending.
  assert.match(plan('2026-12').shortfall.message, /spent more than you earned/);
});

test('month end reasons write money and dates the way the app shows them', () => {
  const { db, add, setBudget } = setup();
  setBudget('Dining Out', 200);
  for (const m of ['2026-09', '2026-10', '2026-11']) {
    add(`${m}-01`, 'Paycheck', -10000, 'INCOME');
    add(`${m}-10`, 'Restaurants', 1450, 'FOOD_AND_DRINK');
  }
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  db.prepare('UPDATE goals SET target_amount = 11957, saved_amount = 2500 WHERE is_emergency_fund = 1').run();
  db.prepare("INSERT INTO goals (name, target_amount, target_date) VALUES ('Vacation', 12000, '2027-05-01')").run();

  const reasons = Object.fromEntries(
    buildTestWiring(db)
      .services.allocationService.suggestAllocations('2026-11', { today: '2026-12-01' })
      .suggestions.map((s) => [s.label, s.reason]),
  );
  assert.equal(reasons['Dining Out budget'], 'Over budget three months in a row, by about $1,250 on average.');
  assert.equal(reasons['Emergency fund'], '$2,500 of a $11,957 target (3 months of spending).');
  assert.equal(reasons['Vacation'], '$12,000 to go by May 1, 2027, about $2,000 a month.');
});
