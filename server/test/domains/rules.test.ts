// The category-rule fixes in issue #153: recategorizing keeps the merchant rule's
// fund, "Always use this fund" makes a fund-only rule that leaves categories alone,
// and the "N moved" counts only transactions whose category or fund changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring } from '../wiring.ts';
import { ruleFields } from '../../src/domains/transactions/rule-service.ts';

const TODAY = '2026-12-04';

function setup() {
  const db = openDatabase(':memory:');
  db.exec(`INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('i', 'x', 'Bank');
    INSERT INTO accounts (account_id, item_id, name, type, balance_current) VALUES ('a', 'i', 'Card', 'credit', 0);`);
  const add = (id: string, date: string, merchant: string, amount: number, primary: string) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount, plaid_category_primary)
         VALUES (?, 'a', ?, ?, ?, ?, ?)`,
      )
      .run(id, date, merchant, merchant, amount, primary);
  const cat = (name: string) => Number(db.prepare('SELECT id FROM categories WHERE name = ?').get(name)!.id);
  const row = (id: string) => ({
    ...db
      .prepare('SELECT category_id, category_source, fund_id, fund_source FROM transactions WHERE transaction_id = ?')
      .get(id),
  });
  const services = buildTestWiring(db).services;
  return { db, add, cat, row, services };
}

test('changing a category with "Always put it here" keeps the rule\'s fund (#153 bug 1)', () => {
  const { add, cat, row, services } = setup();
  add('oil1', '2026-11-01', 'Jiffy Lube', 80, 'TRANSPORTATION');
  add('oil2', '2026-11-20', 'Jiffy Lube', 60, 'TRANSPORTATION');
  const maint = services.fundService.createFund({ name: 'Car maintenance', monthly_amount: 50 });
  services.ruleService.saveRule(
    ruleFields({ pattern: 'Jiffy Lube', category_id: cat('Transportation'), fund_id: maint }),
  );
  services.ruleService.categorizeAllTransactions();
  assert.equal(row('oil1').fund_id, maint);

  services.transactionService.changeTransactionCategory(
    'oil2',
    { category_id: cat('Bills & Services'), remember: true },
    TODAY,
  );
  assert.deepEqual(row('oil1'), {
    category_id: cat('Bills & Services'),
    category_source: 'rule',
    fund_id: maint,
    fund_source: 'rule',
  });
  assert.equal(row('oil2').fund_id, maint);
});

test("recategorizing without apply_past keeps an existing rule's start day", () => {
  const { db, add, cat, services } = setup();
  add('t1', '2026-11-01', 'Shell', 40, 'TRANSPORTATION');
  services.ruleService.saveRule(
    ruleFields({ pattern: 'Shell', category_id: cat('Transportation'), apply_past: false }, {}, '2026-10-01'),
  );
  services.transactionService.changeTransactionCategory('t1', { category_id: cat('Travel'), remember: true }, TODAY);
  const rule = db.prepare("SELECT category_id, starts_on FROM rules WHERE pattern = 'Shell'").get();
  assert.deepEqual({ ...rule }, { category_id: cat('Travel'), starts_on: '2026-10-01' });
});

test('"Always use this fund" makes a fund-only rule that leaves categories alone (#153 bug 2)', () => {
  const { db, add, cat, row, services } = setup();
  for (let i = 1; i <= 3; i++) add(`c${i}`, `2026-11-0${i}`, 'Chipotle', 12, 'FOOD_AND_DRINK');
  const fun = services.fundService.createFund({ name: 'Fun money', monthly_amount: 50 });
  services.ruleService.categorizeAllTransactions();
  // This one charge was moved to Groceries by hand, and the category rule was declined.
  services.transactionService.changeTransactionCategory('c3', { category_id: cat('Groceries') }, TODAY);

  const res = services.transactionService.changeTransactionFund('c3', { fund_id: fun, remember: true }, TODAY);
  const rule = db.prepare('SELECT category_id, fund_id FROM rules WHERE id = ?').get(res.rule!.id);
  assert.deepEqual({ ...rule }, { category_id: null, fund_id: fun });
  assert.deepEqual(row('c1'), {
    category_id: cat('Dining Out'),
    category_source: 'plaid',
    fund_id: fun,
    fund_source: 'rule',
  });
  assert.equal(res.rule!.moved, 2, 'two other charges now draw from the fund');

  // The rules list shows it with no category, counting the charges it picks the fund for.
  const listed = services.ruleService.getRulesWithCounts().find((r) => r.id === res.rule!.id)!;
  assert.deepEqual([listed.category, listed.matches], [null, 2]);
});

test('a fund-only rule lets an older category rule still sort', () => {
  const { add, cat, row, services } = setup();
  add('t1', '2026-11-01', 'Costco Gas', 50, 'GENERAL_MERCHANDISE');
  const car = services.fundService.createFund({ name: 'Car', monthly_amount: 50 });
  services.ruleService.addRule({ pattern: 'Costco', category_id: cat('Groceries') }, TODAY);
  services.ruleService.addRule({ pattern: 'Costco Gas', fund_id: car }, TODAY);
  assert.deepEqual(row('t1'), {
    category_id: cat('Groceries'),
    category_source: 'rule',
    fund_id: car,
    fund_source: 'rule',
  });
});

test('a rule needs a category or a fund; deleting its fund deletes a fund-only rule', () => {
  const { db, cat, services } = setup();
  assert.throws(() => services.ruleService.addRule({ pattern: 'Lyft' }, TODAY), { status: 400 });
  assert.throws(() => services.ruleService.addRule({ pattern: 'Lyft', category_id: '' }, TODAY), { status: 400 });
  const car = services.fundService.createFund({ name: 'Car', monthly_amount: 50 });
  const fundOnly = services.ruleService.addRule({ pattern: 'Lyft', fund_id: car }, TODAY).id;
  const both = services.ruleService.addRule({ pattern: 'Uber', category_id: cat('Travel'), fund_id: car }, TODAY).id;
  // Changing a rule can't take away both.
  assert.throws(() => services.ruleService.changeRule(fundOnly, { fund_id: null }, TODAY), { status: 400 });

  services.fundService.deleteFund(car);
  const left = db.prepare('SELECT id, fund_id FROM rules ORDER BY id').all();
  assert.deepEqual(
    left.map((r) => ({ ...r })),
    [{ id: both, fund_id: null }],
  );
});

test('"N moved" counts only transactions whose category or fund changed (#153 bug 4)', () => {
  const { add, cat, services } = setup();
  for (let i = 1; i <= 4; i++) add(`s${i}`, `2026-11-0${i}`, 'Starbucks', 5, 'FOOD_AND_DRINK');
  add('s5', '2026-11-05', 'Starbucks', 5, 'GENERAL_MERCHANDISE'); // the bank put this one in Shopping
  services.ruleService.categorizeAllTransactions();

  // All but one are already in Dining Out, so the rule moves one.
  const made = services.ruleService.addRule({ pattern: 'Starbucks', category_id: cat('Dining Out') }, TODAY);
  assert.equal(made.recategorized, 1);

  // Saving it again changes nothing.
  assert.equal(services.ruleService.categorizeAllTransactions(), 0);

  // A fund on the rule moves all five into the fund.
  const fun = services.fundService.createFund({ name: 'Fun', monthly_amount: 20 });
  assert.equal(services.ruleService.changeRule(made.id, { fund_id: fun }, TODAY).recategorized, 5);
});

test('"Put every X in Y?" and a suggestion keep the merchant rule\'s fund', () => {
  const { db, add, cat, row, services } = setup();
  for (let i = 1; i <= 3; i++) add(`c${i}`, `2026-11-0${i}`, 'Chipotle', 12, 'FOOD_AND_DRINK');
  const fun = services.fundService.createFund({ name: 'Fun money', monthly_amount: 50 });
  services.ruleService.addRule({ pattern: 'Chipotle', fund_id: fun }, TODAY);
  // The offer and a suggestion both send only the words and a category.
  services.ruleService.addRule({ pattern: 'Chipotle', category_id: cat('Groceries'), apply_past: true }, TODAY);
  const rules = db.prepare('SELECT category_id, fund_id FROM rules').all();
  assert.deepEqual(
    rules.map((r) => ({ ...r })),
    [{ category_id: cat('Groceries'), fund_id: fun }],
  );
  assert.equal(row('c1').fund_id, fun);
});

test("a fund-only rule from Settings keeps the merchant's category rule", () => {
  const { db, add, cat, row, services } = setup();
  add('t1', '2026-11-01', 'Target', 30, 'GENERAL_MERCHANDISE');
  const home = services.fundService.createFund({ name: 'Home', monthly_amount: 50 });
  services.ruleService.addRule({ pattern: 'Target', category_id: cat('Groceries') }, TODAY);
  services.ruleService.addRule({ pattern: 'Target', category_id: null, fund_id: home }, TODAY);
  const rules = db.prepare('SELECT category_id, fund_id FROM rules').all();
  assert.deepEqual(
    rules.map((r) => ({ ...r })),
    [{ category_id: cat('Groceries'), fund_id: home }],
  );
  assert.deepEqual(row('t1'), {
    category_id: cat('Groceries'),
    category_source: 'rule',
    fund_id: home,
    fund_source: 'rule',
  });
});

test('"Also change the ones I set by hand" on a fund-only rule leaves hand-picked categories', () => {
  const { add, cat, row, services } = setup();
  add('t1', '2026-11-01', 'Target', 30, 'GENERAL_MERCHANDISE');
  services.ruleService.categorizeAllTransactions();
  services.transactionService.changeTransactionCategory('t1', { category_id: cat('Groceries') }, TODAY);
  const home = services.fundService.createFund({ name: 'Home', monthly_amount: 50 });
  const res = services.ruleService.addRule({ pattern: 'Target', fund_id: home, include_by_hand: true }, TODAY);
  assert.equal(res.released, 0);
  assert.deepEqual(row('t1'), {
    category_id: cat('Groceries'),
    category_source: 'user',
    fund_id: home,
    fund_source: 'rule',
  });
});

test('"Always use this fund" with an existing rule keeps its category', () => {
  const { db, add, cat, services } = setup();
  add('t1', '2026-11-01', 'Jiffy Lube', 80, 'TRANSPORTATION');
  services.ruleService.addRule({ pattern: 'Jiffy Lube', category_id: cat('Bills & Services') }, TODAY);
  const car = services.fundService.createFund({ name: 'Car', monthly_amount: 50 });
  services.transactionService.changeTransactionFund('t1', { fund_id: car, remember: true }, TODAY);
  const rule = db.prepare('SELECT category_id, fund_id FROM rules').get();
  assert.deepEqual({ ...rule }, { category_id: cat('Bills & Services'), fund_id: car });
});

test("deleting a fund with groups deletes a group's fund-only rule; a raw delete that would leave one is refused", () => {
  const { db, services } = setup();
  const car = services.fundService.createFund({ name: 'Car', monthly_amount: 0 });
  const maint = services.fundService.createFund({ name: 'Maintenance', parent_id: car, monthly_amount: 50 });
  services.ruleService.addRule({ pattern: 'Jiffy Lube', fund_id: maint }, TODAY);
  assert.throws(() => db.prepare('DELETE FROM funds WHERE id = ?').run(maint), /CHECK constraint failed/);
  services.fundService.deleteFund(car);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rules').get()!.n, 0);
});

test('Undo: a rule change reports the merchant rule as it was, and PUT /rules puts it back, start day too', () => {
  const { db, add, cat, row, services } = setup();
  add('t1', '2026-11-01', 'Shell', 40, 'TRANSPORTATION');
  add('t2', '2026-11-20', 'Shell', 30, 'TRANSPORTATION');
  const car = services.fundService.createFund({ name: 'Car', monthly_amount: 50 });
  const before = {
    pattern: 'Shell',
    category_id: cat('Transportation'),
    min_amount: null,
    max_amount: null,
    starts_on: '2026-11-15',
    fund_id: car,
  };
  services.ruleService.saveRule(before);
  services.ruleService.categorizeAllTransactions();

  const saved = services.transactionService.changeTransactionCategory(
    't2',
    { category_id: cat('Travel'), remember: true, apply_past: true },
    TODAY,
  );
  assert.deepEqual(saved.rule?.previous, before);
  // Undo: the rule as it was, then the transaction back to automatic.
  services.ruleService.changeRule(saved.rule!.id, saved.rule!.previous!, TODAY);
  services.transactionService.changeTransactionCategory('t2', { category_id: null }, TODAY);
  const rules = db.prepare('SELECT pattern, category_id, min_amount, max_amount, starts_on, fund_id FROM rules').all();
  assert.deepEqual(
    rules.map((r) => ({ ...r })),
    [before],
  );
  assert.deepEqual(row('t2'), {
    category_id: cat('Transportation'),
    category_source: 'rule',
    fund_id: car,
    fund_source: 'rule',
  });
  // t1 is before the start day, so the bank's category again.
  assert.equal(row('t1').category_source, 'plaid');

  // A new rule reports no previous one: Undo deletes it.
  add('t3', '2026-11-02', 'Costco', 90, 'GENERAL_MERCHANDISE');
  const made = services.transactionService.changeTransactionCategory(
    't3',
    { category_id: cat('Groceries'), remember: true },
    TODAY,
  );
  assert.equal(made.rule?.previous, null);
});

test('Undo: "Always use this fund" reports the merchant rule as it was, or none', () => {
  const { add, cat, services } = setup();
  add('t1', '2026-11-01', 'Jiffy Lube', 80, 'TRANSPORTATION');
  const car = services.fundService.createFund({ name: 'Car', monthly_amount: 50 });
  const made = services.transactionService.changeTransactionFund('t1', { fund_id: car, remember: true }, TODAY);
  assert.equal(made.rule?.previous, null);

  add('t2', '2026-11-01', 'Kroger', 50, 'FOOD_AND_DRINK');
  services.ruleService.addRule({ pattern: 'Kroger', category_id: cat('Groceries') }, TODAY);
  const changed = services.transactionService.changeTransactionFund('t2', { fund_id: car, remember: true }, TODAY);
  assert.deepEqual(changed.rule?.previous, {
    pattern: 'Kroger',
    category_id: cat('Groceries'),
    min_amount: null,
    max_amount: null,
    starts_on: null,
    fund_id: null,
  });
});
