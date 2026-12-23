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
    ruleFields({ pattern: 'Jiffy Lube', category_id: cat('Transportation'), fund_id: maint }, {}, TODAY),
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
  // The fund-only rule stays a rule of its own and keeps picking the fund.
  const rules = db.prepare('SELECT category_id, fund_id FROM rules ORDER BY id').all();
  assert.deepEqual(
    rules.map((r) => ({ ...r })),
    [
      { category_id: null, fund_id: fun },
      { category_id: cat('Groceries'), fund_id: null },
    ],
  );
  assert.equal(row('c1').fund_id, fun);

  // A category rule that replaces a category rule keeps that rule's fund.
  const car = services.fundService.createFund({ name: 'Car', monthly_amount: 50 });
  const id = Number(db.prepare('SELECT id FROM rules WHERE category_id IS NOT NULL').get()!.id);
  services.ruleService.changeRule(id, { fund_id: car }, TODAY);
  services.ruleService.addRule({ pattern: 'Chipotle', category_id: cat('Dining Out') }, TODAY);
  assert.deepEqual(
    { ...db.prepare('SELECT category_id, fund_id FROM rules WHERE category_id IS NOT NULL').get() },
    { category_id: cat('Dining Out'), fund_id: car },
  );
});

test("a fund-only rule from Settings keeps the merchant's category rule", () => {
  const { db, add, cat, row, services } = setup();
  add('t1', '2026-11-01', 'Target', 30, 'GENERAL_MERCHANDISE');
  const home = services.fundService.createFund({ name: 'Home', monthly_amount: 50 });
  services.ruleService.addRule({ pattern: 'Target', category_id: cat('Groceries') }, TODAY);
  services.ruleService.addRule({ pattern: 'Target', category_id: null, fund_id: home }, TODAY);
  const rules = db.prepare('SELECT category_id, fund_id FROM rules ORDER BY id').all();
  assert.deepEqual(
    rules.map((r) => ({ ...r })),
    [
      { category_id: cat('Groceries'), fund_id: null },
      { category_id: null, fund_id: home },
    ],
  );
  assert.deepEqual(row('t1'), {
    category_id: cat('Groceries'),
    category_source: 'rule',
    fund_id: home,
    fund_source: 'rule',
  });
});

// Review of #153, finding 1: a fund-only rule and a category rule for the same
// words each keep their own start day, so neither moves past transactions the
// other was told to leave.
test('a fund-only rule that starts today leaves the past of an all-past category rule alone', () => {
  const { db, add, cat, row, services } = setup();
  add('s1', '2026-11-01', 'Starbucks', 6, 'FOOD_AND_DRINK');
  add('s2', '2026-11-20', 'Starbucks', 7, 'FOOD_AND_DRINK');
  services.ruleService.addRule({ pattern: 'Starbucks', category_id: cat('Groceries'), apply_past: true }, TODAY);
  const fun = services.fundService.createFund({ name: 'Fun', monthly_amount: 20 });
  services.ruleService.addRule({ pattern: 'Starbucks', fund_id: fun, apply_past: false }, TODAY);
  for (const id of ['s1', 's2']) {
    assert.deepEqual(row(id), {
      category_id: cat('Groceries'),
      category_source: 'rule',
      fund_id: null,
      fund_source: null,
    });
  }
  const rules = db.prepare('SELECT category_id, fund_id, starts_on FROM rules ORDER BY id').all();
  assert.deepEqual(
    rules.map((r) => ({ ...r })),
    [
      { category_id: cat('Groceries'), fund_id: null, starts_on: null },
      { category_id: null, fund_id: fun, starts_on: TODAY },
    ],
  );
});

test('"Move the past ones too" on a recategorize leaves a fund-only rule\'s start day alone', () => {
  const { db, add, cat, row, services } = setup();
  add('s1', '2026-11-01', 'Starbucks', 6, 'FOOD_AND_DRINK');
  add('s2', '2026-11-20', 'Starbucks', 7, 'FOOD_AND_DRINK');
  const fun = services.fundService.createFund({ name: 'Fun', monthly_amount: 20 });
  services.ruleService.addRule({ pattern: 'Starbucks', fund_id: fun, apply_past: false }, TODAY);
  services.transactionService.changeTransactionCategory(
    's2',
    { category_id: cat('Groceries'), remember: true, apply_past: true },
    TODAY,
  );
  assert.deepEqual(row('s1'), {
    category_id: cat('Groceries'),
    category_source: 'rule',
    fund_id: null,
    fund_source: null,
  });
  assert.equal(row('s2').fund_id, null);
  const rules = db.prepare('SELECT category_id, fund_id, starts_on FROM rules ORDER BY id').all();
  assert.deepEqual(
    rules.map((r) => ({ ...r })),
    [
      { category_id: null, fund_id: fun, starts_on: TODAY },
      { category_id: cat('Groceries'), fund_id: null, starts_on: null },
    ],
  );
});

test('"Always use this fund" updates the merchant\'s fund-only rule before its category rule', () => {
  const { db, add, cat, services } = setup();
  add('t1', '2026-11-01', 'Target', 30, 'GENERAL_MERCHANDISE');
  services.ruleService.addRule({ pattern: 'Target', category_id: cat('Groceries') }, TODAY);
  const home = services.fundService.createFund({ name: 'Home', monthly_amount: 50 });
  const kids = services.fundService.createFund({ name: 'Kids', monthly_amount: 50 });
  services.ruleService.addRule({ pattern: 'Target', fund_id: home }, TODAY);
  services.transactionService.changeTransactionFund('t1', { fund_id: kids, remember: true }, TODAY);
  const rules = db.prepare('SELECT category_id, fund_id FROM rules ORDER BY id').all();
  assert.deepEqual(
    rules.map((r) => ({ ...r })),
    [
      { category_id: cat('Groceries'), fund_id: null },
      { category_id: null, fund_id: kids },
    ],
  );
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

const rulesNow = (db: ReturnType<typeof setup>['db']) =>
  db
    .prepare(
      'SELECT id, pattern, category_id, created_at, min_amount, max_amount, starts_on, fund_id FROM rules ORDER BY id',
    )
    .all()
    .map((r) => ({ ...r }));

test('Undo of "Always put X here" puts the old rule back in its place, so other charges go back too', () => {
  const { db, add, cat, row, services } = setup();
  add('t1', '2026-11-01', 'Shell', 40, 'TRANSPORTATION');
  add('t2', '2026-11-20', 'Shell', 30, 'TRANSPORTATION');
  add('oil', '2026-11-21', 'Shell Oil Change', 70, 'TRANSPORTATION');
  const car = services.fundService.createFund({ name: 'Car', monthly_amount: 50 });
  // "Shell" is older than "Shell Oil", so Shell Oil Change goes to Bills.
  services.ruleService.saveRule(
    ruleFields(
      { pattern: 'Shell', category_id: cat('Transportation'), fund_id: car, apply_past: false },
      {},
      '2026-11-15',
    ),
  );
  services.ruleService.saveRule(ruleFields({ pattern: 'Shell Oil', category_id: cat('Bills & Services') }, {}, TODAY));
  services.ruleService.categorizeAllTransactions();
  const before = rulesNow(db);
  const rowsBefore = ['t1', 't2', 'oil'].map(row);
  assert.equal(row('oil').category_id, cat('Bills & Services'));

  const saved = services.transactionService.changeTransactionCategory(
    't2',
    { category_id: cat('Travel'), remember: true, apply_past: true },
    TODAY,
  );
  assert.deepEqual(
    saved.rule?.previous.map((r) => ({ ...r })),
    [before[0]],
  );
  assert.equal(row('oil').category_id, cat('Travel'));

  // Undo: the rule, then the transaction back to automatic.
  services.ruleService.undoRuleChange(saved.rule!.id, saved.rule!.previous);
  services.transactionService.changeTransactionCategory('t2', { category_id: null }, TODAY);
  assert.deepEqual(rulesNow(db), before);
  assert.deepEqual(['t1', 't2', 'oil'].map(row), rowsBefore);
});

test('Undo of one Save that made a category rule and then a fund rule leaves no rule', () => {
  const { db, add, cat, row, services } = setup();
  add('t1', '2026-11-01', 'Jiffy Lube', 80, 'TRANSPORTATION');
  add('t2', '2026-11-20', 'Jiffy Lube', 60, 'TRANSPORTATION');
  const car = services.fundService.createFund({ name: 'Car', monthly_amount: 50 });
  services.ruleService.categorizeAllTransactions();
  const rowsBefore = ['t1', 't2'].map(row);
  const category = services.transactionService.changeTransactionCategory(
    't2',
    { category_id: cat('Bills & Services'), remember: true },
    TODAY,
  );
  assert.deepEqual(category.rule?.previous, []);
  const fund = services.transactionService.changeTransactionFund('t2', { fund_id: car, remember: true }, TODAY);
  // The fund went onto the rule the category made.
  assert.equal(fund.rule?.id, category.rule?.id);
  assert.equal(fund.rule?.previous?.fund_id, null);
  assert.equal(row('t1').fund_id, car);

  // Undo, last first: the fund rule, then the category rule, then the transaction.
  services.ruleService.undoRuleChange(fund.rule!.id, fund.rule!.previous);
  services.ruleService.undoRuleChange(category.rule!.id, category.rule!.previous);
  services.transactionService.changeTransactionFund('t2', { fund_id: 'auto' }, TODAY);
  services.transactionService.changeTransactionCategory('t2', { category_id: null }, TODAY);
  assert.deepEqual(rulesNow(db), []);
  assert.deepEqual(['t1', 't2'].map(row), rowsBefore);
});

test('Undo of a rule change is refused for a rule that is gone or a previous rule that is not one', () => {
  const { db, add, cat, services } = setup();
  add('t1', '2026-11-01', 'Kroger', 50, 'FOOD_AND_DRINK');
  const id = services.ruleService.addRule({ pattern: 'Kroger', category_id: cat('Groceries') }, TODAY).id;
  assert.throws(() => services.ruleService.undoRuleChange(id + 1, null), /That rule is gone/);
  assert.throws(() => services.ruleService.undoRuleChange(id, { pattern: 'Kroger' }), /its id/);
  assert.throws(
    () =>
      services.ruleService.undoRuleChange(id, {
        id: 1,
        created_at: '2026-01-01 10:00:00',
        pattern: 'Kroger',
        category_id: 999,
      }),
    /Unknown category/,
  );
  // An id newer than the rule's own, or a made-up time, is not a rule it replaced.
  const ok = { id: 1, created_at: '2026-01-01 10:00:00', pattern: 'Costco', category_id: cat('Groceries') };
  assert.throws(() => services.ruleService.undoRuleChange(id, { ...ok, id: Number.MAX_SAFE_INTEGER }), /its id/);
  assert.throws(() => services.ruleService.undoRuleChange(id, { ...ok, id: 0 }), /its id/);
  assert.throws(() => services.ruleService.undoRuleChange(id, { ...ok, created_at: 'garbage' }), /created_at/);
  // Only a rule with the same words, and never one whose id is taken.
  services.ruleService.addRule({ pattern: 'Costco', category_id: cat('Shopping') }, TODAY);
  const costco = rulesNow(db).find((r) => r.pattern === 'Costco')!;
  assert.throws(
    () => services.ruleService.undoRuleChange(costco.id, { ...ok, id: id, pattern: 'kroger' }),
    /other words/,
  );
  assert.throws(() => services.ruleService.undoRuleChange(costco.id, { ...ok, id: id }), /already there/);
  assert.equal(rulesNow(db).length, 2);
  db.prepare("DELETE FROM rules WHERE pattern = 'Costco'").run();
  // A refused undo changes nothing.
  assert.equal(rulesNow(db).length, 1);
});

test('a rule preview says whether it catches more merchant names than it lists', () => {
  const { add, services } = setup();
  const names = ['Amazon', 'Amazon Prime', 'Amazon Fresh', 'Amazon Music', 'Amazon Kindle'];
  names.forEach((name, i) => add(`a${i}`, '2026-11-01', name, 10, 'GENERAL_MERCHANDISE'));
  assert.deepEqual(services.ruleService.previewRule({ pattern: 'Amazon' }, TODAY).more_examples, false);
  add('a5', '2026-11-02', 'Amazon Video', 10, 'GENERAL_MERCHANDISE');
  const preview = services.ruleService.previewRule({ pattern: 'Amazon' }, TODAY);
  assert.equal(preview.examples.length, 5);
  assert.equal(preview.more_examples, true);
});

// Second review of #155, finding 1: a fund-only rule picks the fund before a
// category rule's fund, so re-saving the category rule as newest doesn't take
// the fund away.
test("a recategorize that re-saves a category rule with a fund keeps a newer fund-only rule's fund", () => {
  const { db, add, cat, row, services } = setup();
  add('s1', '2026-11-01', 'Starbucks', 6, 'FOOD_AND_DRINK');
  add('s2', '2026-12-05', 'Starbucks', 7, 'FOOD_AND_DRINK');
  add('s3', '2026-12-06', 'Starbucks', 8, 'FOOD_AND_DRINK');
  const x = services.fundService.createFund({ name: 'X', monthly_amount: 20 });
  const y = services.fundService.createFund({ name: 'Y', monthly_amount: 20 });
  services.ruleService.addRule(
    { pattern: 'Starbucks', category_id: cat('Groceries'), fund_id: x, apply_past: true },
    TODAY,
  );
  services.ruleService.addRule({ pattern: 'Starbucks', fund_id: y, apply_past: false }, TODAY);
  assert.equal(row('s1').fund_id, x);
  assert.equal(row('s2').fund_id, y);

  services.transactionService.changeTransactionCategory(
    's3',
    { category_id: cat('Dining Out'), remember: true },
    TODAY,
  );
  assert.deepEqual(row('s2'), {
    category_id: cat('Dining Out'),
    category_source: 'rule',
    fund_id: y,
    fund_source: 'rule',
  });
  assert.equal(row('s1').fund_id, x);
  // The rules list counts the same way: the fund-only rule picks the fund for s2 and s3.
  const fundOnly = services.ruleService.getRulesWithCounts().find((r) => r.category_id == null);
  assert.equal(fundOnly?.matches, 2);
  const rules = db.prepare('SELECT category_id, fund_id, starts_on FROM rules ORDER BY id').all();
  assert.deepEqual(
    rules.map((r) => ({ ...r })),
    [
      { category_id: null, fund_id: y, starts_on: TODAY },
      { category_id: cat('Dining Out'), fund_id: x, starts_on: null },
    ],
  );
});

// Second review of #155, finding 2: giving a fund-only rule a category in
// Settings would replace the category rule for the same words, so it is refused.
test('giving a rule the other kind is refused when a rule of that kind has the same words', () => {
  const { db, add, cat, row, services } = setup();
  add('s1', '2026-11-01', 'Starbucks', 6, 'FOOD_AND_DRINK');
  services.ruleService.addRule({ pattern: 'Starbucks', category_id: cat('Groceries'), apply_past: true }, TODAY);
  const y = services.fundService.createFund({ name: 'Y', monthly_amount: 20 });
  const fundOnly = services.ruleService.addRule({ pattern: 'Starbucks', fund_id: y, apply_past: false }, TODAY);
  const rulesBefore = db.prepare('SELECT * FROM rules ORDER BY id').all();
  const edit = {
    pattern: 'Starbucks',
    category_id: cat('Groceries'),
    fund_id: y,
    min_amount: null,
    max_amount: null,
    apply_past: false,
  };
  assert.throws(() => services.ruleService.changeRule(fundOnly.id, edit, TODAY), {
    status: 400,
    message: 'There is already a rule for these words that sets a category; change that one',
  });
  assert.deepEqual(db.prepare('SELECT * FROM rules ORDER BY id').all(), rulesBefore);
  assert.equal(row('s1').category_id, cat('Groceries'));

  // And the other way: a category rule made fund-only onto a fund-only rule's words.
  const categoryRule = (rulesBefore[0] as { id: number }).id;
  assert.throws(() => services.ruleService.changeRule(categoryRule, { category_id: null, fund_id: y }, TODAY), {
    status: 400,
    message: 'There is already a fund-only rule for these words; change that one',
  });
  assert.deepEqual(db.prepare('SELECT * FROM rules ORDER BY id').all(), rulesBefore);
});

test("Undo of a category rule leaves the merchant's fund-only rule as it was", () => {
  const { db, add, cat, row, services } = setup();
  add('t1', '2026-11-01', 'Jiffy Lube', 80, 'TRANSPORTATION');
  add('t2', '2026-11-20', 'Jiffy Lube', 60, 'TRANSPORTATION');
  const car = services.fundService.createFund({ name: 'Car', monthly_amount: 50 });
  // Only a fund-only rule at first: the category Save makes a new rule beside it.
  services.ruleService.addRule({ pattern: 'Jiffy Lube', fund_id: car }, TODAY);
  const onlyFund = rulesNow(db);
  const rowsBefore = ['t1', 't2'].map(row);
  const made = services.transactionService.changeTransactionCategory(
    't2',
    { category_id: cat('Bills & Services'), remember: true },
    TODAY,
  );
  assert.deepEqual(made.rule?.previous, []);
  assert.equal(rulesNow(db).length, 2);
  services.ruleService.undoRuleChange(made.rule!.id, made.rule!.previous);
  services.transactionService.changeTransactionCategory('t2', { category_id: null }, TODAY);
  assert.deepEqual(rulesNow(db), onlyFund);
  assert.deepEqual(['t1', 't2'].map(row), rowsBefore);

  // With a category rule too: the Save replaces only that one, and Undo puts it back.
  services.ruleService.addRule({ pattern: 'Jiffy Lube', category_id: cat('Transportation') }, TODAY);
  const both = rulesNow(db);
  const bothRows = ['t1', 't2'].map(row);
  const changed = services.transactionService.changeTransactionCategory(
    't2',
    { category_id: cat('Bills & Services'), remember: true },
    TODAY,
  );
  assert.equal(changed.rule?.previous[0]?.category_id, cat('Transportation'));
  assert.deepEqual(
    rulesNow(db).find((r) => r.category_id == null),
    both.find((r) => r.category_id == null),
  );
  services.ruleService.undoRuleChange(changed.rule!.id, changed.rule!.previous);
  services.transactionService.changeTransactionCategory('t2', { category_id: null }, TODAY);
  assert.deepEqual(rulesNow(db), both);
  assert.deepEqual(['t1', 't2'].map(row), bothRows);
});

// Review of #155 (the #153 area): declining "Move the N past ones too", or turning off "Re-sort
// past transactions too", leaves past transactions where they are, through the save and every
// later re-sort. The new category or fund is a newer rule from today on top of the old rule,
// which stays and keeps sorting what came before.
function addStarbucks(add: ReturnType<typeof setup>['add']) {
  add('s1', '2026-11-01', 'Starbucks', 6, 'FOOD_AND_DRINK');
  add('s2', '2026-11-20', 'Starbucks', 7, 'FOOD_AND_DRINK');
  add('s3', '2026-11-25', 'Starbucks', 8, 'FOOD_AND_DRINK');
}
const sortedBy = (category_id: number) => ({ category_id, category_source: 'rule', fund_id: null, fund_source: null });

test('Activity: "Always put it here" without the past ones leaves them in the old rule\'s category', () => {
  const { db, add, cat, row, services } = setup();
  addStarbucks(add);
  const old = services.ruleService.addRule(
    { pattern: 'Starbucks', category_id: cat('Groceries'), apply_past: true },
    TODAY,
  ).id;
  const saved = services.transactionService.changeTransactionCategory(
    's3',
    { category_id: cat('Health'), remember: true, apply_past: false },
    TODAY,
  );
  assert.deepEqual(saved.rule?.previous, [], 'it replaced no rule');
  assert.equal(saved.rule?.recategorized, 0);
  assert.deepEqual(row('s1'), sortedBy(cat('Groceries')));
  assert.deepEqual(row('s2'), sortedBy(cat('Groceries')));
  assert.deepEqual(
    rulesNow(db).map((r) => [r.id, r.category_id, r.starts_on]),
    [
      [old, cat('Groceries'), null],
      [saved.rule!.id, cat('Health'), TODAY],
    ],
  );
  // A later, unrelated re-sort leaves them too, and new ones go to Health.
  services.ruleService.addRule({ pattern: 'Shell', category_id: cat('Travel'), apply_past: true }, TODAY);
  add('s4', '2026-12-05', 'Starbucks', 9, 'FOOD_AND_DRINK');
  services.ruleService.categorizeAllTransactions();
  assert.deepEqual(row('s1'), sortedBy(cat('Groceries')));
  assert.deepEqual(row('s4'), sortedBy(cat('Health')));
  // The sheet and the rules list name the rule that sorts each one.
  assert.equal(services.ruleService.getCategoryRuleForTransaction('s1')?.id, old);
  assert.equal(services.ruleService.getCategoryRuleForTransaction('s4')?.id, saved.rule!.id);
  const counts = new Map(services.ruleService.getRulesWithCounts().map((r) => [r.id, r.matches]));
  assert.equal(counts.get(old), 2, 's1 and s2 (s3 is set by hand)');
  assert.equal(counts.get(saved.rule!.id), 1);
});

test('Activity: leaving the past out of a rule that started earlier starts the new one today', () => {
  const { db, add, cat, row, services } = setup();
  addStarbucks(add);
  services.ruleService.saveRule(
    ruleFields({ pattern: 'Starbucks', category_id: cat('Groceries'), apply_past: false }, {}, '2026-11-15'),
  );
  services.ruleService.categorizeAllTransactions();
  assert.equal(row('s1').category_id, cat('Dining Out'), 'from before the rule started');
  services.transactionService.changeTransactionCategory(
    's3',
    { category_id: cat('Health'), remember: true, apply_past: false },
    TODAY,
  );
  // s2 came after the old rule's start day but before today: it stays.
  assert.deepEqual(row('s2'), sortedBy(cat('Groceries')));
  assert.equal(row('s1').category_id, cat('Dining Out'));
  assert.deepEqual(
    rulesNow(db).map((r) => [r.category_id, r.starts_on]),
    [
      [cat('Groceries'), '2026-11-15'],
      [cat('Health'), TODAY],
    ],
  );
});

test('Undo of a Save that put a newer rule on top takes only that one away', () => {
  const { db, add, cat, row, services } = setup();
  addStarbucks(add);
  services.ruleService.addRule({ pattern: 'Starbucks', category_id: cat('Groceries'), apply_past: true }, TODAY);
  const before = rulesNow(db);
  const rowsBefore = ['s1', 's2', 's3'].map(row);
  const saved = services.transactionService.changeTransactionCategory(
    's3',
    { category_id: cat('Health'), remember: true, apply_past: false },
    TODAY,
  );
  services.ruleService.undoRuleChange(saved.rule!.id, saved.rule!.previous);
  services.transactionService.changeTransactionCategory('s3', { category_id: null }, TODAY);
  assert.deepEqual(rulesNow(db), before);
  assert.deepEqual(['s1', 's2', 's3'].map(row), rowsBefore);
});

test('"Move the past ones too" over two rules for the words leaves one, and Undo puts both back', () => {
  const { db, add, cat, row, services } = setup();
  addStarbucks(add);
  services.ruleService.addRule({ pattern: 'Starbucks', category_id: cat('Groceries'), apply_past: true }, TODAY);
  services.transactionService.changeTransactionCategory(
    's3',
    { category_id: cat('Health'), remember: true, apply_past: false },
    TODAY,
  );
  const layered = rulesNow(db);
  const rowsBefore = ['s1', 's2', 's3'].map(row);

  const saved = services.transactionService.changeTransactionCategory(
    's2',
    { category_id: cat('Dining Out'), remember: true, apply_past: true },
    TODAY,
  );
  assert.deepEqual(
    rulesNow(db).map((r) => [r.id, r.category_id, r.starts_on]),
    [[saved.rule!.id, cat('Dining Out'), null]],
  );
  assert.deepEqual(row('s1'), sortedBy(cat('Dining Out')));
  // Both replaced rules, newest first, as they were.
  assert.deepEqual(
    saved.rule!.previous.map((r) => ({ ...r })),
    [...layered].reverse(),
  );

  services.ruleService.undoRuleChange(saved.rule!.id, saved.rule!.previous);
  services.transactionService.changeTransactionCategory('s2', { category_id: null }, TODAY);
  assert.deepEqual(rulesNow(db), layered);
  assert.deepEqual(['s1', 's2', 's3'].map(row), rowsBefore);
});

test('Undo never puts back a rule beside the same rule it would cover', () => {
  const { db, add, cat, services } = setup();
  addStarbucks(add);
  services.ruleService.addRule({ pattern: 'Starbucks', category_id: cat('Groceries'), apply_past: true }, TODAY);
  const saved = services.transactionService.changeTransactionCategory(
    's3',
    { category_id: cat('Health'), remember: true, apply_past: false },
    TODAY,
  );
  const [old, layer] = rulesNow(db);
  // A copy of the old rule under the new one's free id would be a second rule for every day.
  assert.throws(() => services.ruleService.undoRuleChange(layer.id, [{ ...old, id: layer.id }]), /already there/);
  assert.throws(() => services.ruleService.undoRuleChange(layer.id, ['not a rule']), /a list of rules/);
  assert.deepEqual(
    rulesNow(db).map((r) => r.id),
    [old.id, saved.rule!.id],
    'a refused undo changes nothing',
  );
});

test('Settings: a new category with re-sort off goes on top of an all-past rule, which keeps the past', () => {
  const { db, add, cat, row, services } = setup();
  addStarbucks(add);
  const { id } = services.ruleService.addRule(
    { pattern: 'Starbucks', category_id: cat('Groceries'), apply_past: true },
    TODAY,
  );
  const res = services.ruleService.changeRule(id, { category_id: cat('Health'), apply_past: false }, TODAY);
  assert.notEqual(res.id, id);
  assert.equal(res.recategorized, 0);
  for (const t of ['s1', 's2', 's3']) assert.deepEqual(row(t), sortedBy(cat('Groceries')));
  assert.deepEqual(
    rulesNow(db).map((r) => [r.id, r.category_id, r.starts_on]),
    [
      [id, cat('Groceries'), null],
      [res.id, cat('Health'), TODAY],
    ],
  );
  services.ruleService.categorizeAllTransactions();
  assert.deepEqual(row('s1'), sortedBy(cat('Groceries')));
  const counts = new Map(services.ruleService.getRulesWithCounts().map((r) => [r.id, r.matches]));
  assert.deepEqual([counts.get(id), counts.get(res.id)], [3, 0]);

  // Turning re-sort off with nothing else changed leaves the rule as it was.
  const left = rulesNow(db);
  services.ruleService.changeRule(id, { category_id: cat('Groceries'), apply_past: false }, TODAY);
  assert.deepEqual(rulesNow(db), left);

  // With re-sort on, the change covers every day: the newer rule goes, and the past moves.
  services.ruleService.changeRule(id, { category_id: cat('Travel'), apply_past: true }, TODAY);
  assert.deepEqual(
    rulesNow(db).map((r) => [r.id, r.category_id, r.starts_on]),
    [[id, cat('Travel'), null]],
  );
  assert.deepEqual(row('s1'), sortedBy(cat('Travel')));
});

test("Settings: a fund-only rule's new fund with re-sort off leaves past funds", () => {
  const { db, add, row, services } = setup();
  addStarbucks(add);
  const a = services.fundService.createFund({ name: 'A', monthly_amount: 20 });
  const b = services.fundService.createFund({ name: 'B', monthly_amount: 20 });
  const { id } = services.ruleService.addRule({ pattern: 'Starbucks', fund_id: a, apply_past: true }, TODAY);
  const res = services.ruleService.changeRule(id, { fund_id: b, apply_past: false }, TODAY);
  add('s4', '2026-12-05', 'Starbucks', 9, 'FOOD_AND_DRINK');
  services.ruleService.categorizeAllTransactions();
  for (const t of ['s1', 's2', 's3']) assert.deepEqual([row(t).fund_id, row(t).fund_source], [a, 'rule']);
  assert.equal(row('s4').fund_id, b);
  assert.deepEqual(
    rulesNow(db).map((r) => [r.id, r.category_id, r.fund_id, r.starts_on]),
    [
      [id, null, a, null],
      [res.id, null, b, TODAY],
    ],
  );
  const counts = new Map(services.ruleService.getRulesWithCounts().map((r) => [r.id, r.matches]));
  assert.deepEqual([counts.get(id), counts.get(res.id)], [3, 1]);
});

test("Settings: new words or amounts with re-sort off are refused when they'd move past transactions", () => {
  const { db, add, cat, row, services } = setup();
  addStarbucks(add);
  const { id } = services.ruleService.addRule(
    { pattern: 'Starbucks', category_id: cat('Groceries'), apply_past: true },
    TODAY,
  );
  const before = rulesNow(db);
  const refused = { status: 400, message: /would move past transactions this rule sorted/ };
  assert.throws(
    () => services.ruleService.changeRule(id, { pattern: 'Starbucks Reserve', apply_past: false }, TODAY),
    refused,
  );
  assert.throws(() => services.ruleService.changeRule(id, { min_amount: 50, apply_past: false }, TODAY), refused);
  assert.deepEqual(rulesNow(db), before);
  assert.deepEqual(row('s1'), sortedBy(cat('Groceries')));

  // A rule that has sorted nothing yet can change its words.
  const lyft = services.ruleService.addRule(
    { pattern: 'Lyft', category_id: cat('Travel'), apply_past: true },
    TODAY,
  ).id;
  services.ruleService.changeRule(lyft, { pattern: 'Lyft Ride', apply_past: false }, TODAY);
  assert.equal(rulesNow(db).find((r) => r.id === lyft)?.pattern, 'Lyft Ride');
  // And with re-sort on, the change re-sorts the past as asked.
  services.ruleService.changeRule(id, { pattern: 'Starbucks Reserve', apply_past: true }, TODAY);
  assert.equal(row('s1').category_source, 'plaid');
});

test('Settings: moving a rule onto the words of a newer rule that starts earlier is refused', () => {
  const { db, add, cat, services } = setup();
  addStarbucks(add);
  const bean = services.ruleService.addRule(
    { pattern: 'Coffee Bean', category_id: cat('Groceries'), apply_past: false },
    TODAY,
  ).id;
  services.ruleService.addRule({ pattern: 'Starbucks', category_id: cat('Health'), apply_past: true }, TODAY);
  const before = rulesNow(db);
  assert.throws(() => services.ruleService.changeRule(bean, { pattern: 'Starbucks', apply_past: false }, TODAY), {
    status: 400,
    message: 'There is already a newer rule for these words; change that one',
  });
  assert.deepEqual(rulesNow(db), before);
});

// Review of #171. What Settings' rule sheet sends.
const sheet = (pattern: string, category_id: number | null, fund_id: number | null, apply_past: boolean) => ({
  pattern,
  category_id,
  min_amount: '',
  max_amount: '',
  fund_id,
  apply_past,
  include_by_hand: false,
});
// A rule "Starbucks → Groceries from Nov 15", sorted: s1 (Nov 1) is the bank's, s2 and s3 the rule's.
function datedGroceries({ cat, row, services }: ReturnType<typeof setup>) {
  const id = services.ruleService.saveRule(
    ruleFields({ pattern: 'Starbucks', category_id: cat('Groceries'), apply_past: false }, {}, '2026-11-15'),
  ).id;
  services.ruleService.categorizeAllTransactions();
  assert.deepEqual(row('s2'), sortedBy(cat('Groceries')));
  return id;
}

test('Settings: new words or amounts on a dated rule with re-sort off are refused when it sorted past ones', () => {
  const t = setup();
  addStarbucks(t.add);
  const id = datedGroceries(t);
  const before = rulesNow(t.db);
  const refused = { status: 400, message: /would move past transactions this rule sorted/ };
  const sheetFor = (pattern: string) => sheet(pattern, t.cat('Groceries'), null, false);
  assert.throws(() => t.services.ruleService.changeRule(id, sheetFor('Starbucks Reserve'), TODAY), refused);
  assert.throws(
    () => t.services.ruleService.changeRule(id, { ...sheetFor('Starbucks'), min_amount: '50' }, TODAY),
    refused,
  );
  assert.deepEqual(rulesNow(t.db), before);
  assert.deepEqual(t.row('s2'), sortedBy(t.cat('Groceries')));
});

test('Settings: a new category on a dated rule with re-sort off starts today, on top of it', () => {
  const t = setup();
  const { db, add, cat, row, services } = t;
  addStarbucks(add);
  const id = datedGroceries(t);
  const res = services.ruleService.changeRule(id, sheet('Starbucks', cat('Health'), null, false), TODAY);
  assert.equal(res.recategorized, 0);
  // s2 and s3 came after the rule's start day but before today: they stay.
  assert.deepEqual(row('s2'), sortedBy(cat('Groceries')));
  assert.deepEqual(row('s3'), sortedBy(cat('Groceries')));
  assert.deepEqual(
    rulesNow(db).map((r) => [r.id, r.category_id, r.starts_on]),
    [
      [id, cat('Groceries'), '2026-11-15'],
      [res.id, cat('Health'), TODAY],
    ],
  );
  add('s4', '2026-12-10', 'Starbucks', 9, 'FOOD_AND_DRINK');
  services.ruleService.categorizeAllTransactions();
  assert.deepEqual(row('s4'), sortedBy(cat('Health')));
  assert.deepEqual(row('s2'), sortedBy(cat('Groceries')));
});

test('Settings: changing the older of two rules for the same words with re-sort off is refused', () => {
  const { db, add, cat, row, services } = setup();
  addStarbucks(add);
  const a = services.fundService.createFund({ name: 'A', monthly_amount: 1 });
  const b = services.fundService.createFund({ name: 'B', monthly_amount: 1 });
  const groceries = services.ruleService.addRule(sheet('Starbucks', cat('Groceries'), a, true), TODAY).id;
  services.transactionService.changeTransactionCategory(
    's3',
    { category_id: cat('Health'), remember: true, apply_past: false },
    TODAY,
  );
  const before = rulesNow(db);
  const newer = { status: 400, message: 'There is already a newer rule for these words; change that one' };
  assert.throws(
    () => services.ruleService.changeRule(groceries, sheet('Starbucks', cat('Groceries'), b, false), TODAY),
    newer,
  );
  assert.throws(
    () => services.ruleService.changeRule(groceries, sheet('Starbucks', cat('Travel'), a, false), TODAY),
    newer,
  );
  // Saving it unchanged is fine, and changes nothing.
  services.ruleService.changeRule(groceries, sheet('Starbucks', cat('Groceries'), a, false), TODAY);
  assert.deepEqual(rulesNow(db), before);
  add('s4', '2026-12-10', 'Starbucks', 9, 'FOOD_AND_DRINK');
  services.ruleService.categorizeAllTransactions();
  assert.equal(row('s4').category_id, cat('Health'));
});

test('Settings: taking the fund off a rule with re-sort off leaves new ones with no fund', () => {
  const { add, cat, row, services } = setup();
  addStarbucks(add);
  const a = services.fundService.createFund({ name: 'A', monthly_amount: 1 });
  const onlyFund = services.ruleService.addRule(sheet('Starbucks', cat('Groceries'), a, true), TODAY).id;
  const both = services.ruleService.addRule(sheet('Lyft', cat('Travel'), a, true), TODAY).id;
  add('l1', '2026-11-02', 'Lyft', 12, 'TRANSPORTATION');
  services.ruleService.categorizeAllTransactions();
  // Only the fund, and the category with the fund.
  services.ruleService.changeRule(onlyFund, sheet('Starbucks', cat('Groceries'), null, false), TODAY);
  services.ruleService.changeRule(both, sheet('Lyft', cat('Health'), null, false), TODAY);
  add('s4', '2026-12-10', 'Starbucks', 9, 'FOOD_AND_DRINK');
  add('l2', '2026-12-10', 'Lyft', 12, 'TRANSPORTATION');
  services.ruleService.categorizeAllTransactions();
  assert.deepEqual([row('s1').fund_id, row('l1').fund_id], [a, a], 'past ones keep the fund');
  assert.deepEqual(row('s4'), sortedBy(cat('Groceries')));
  assert.deepEqual(row('l2'), sortedBy(cat('Health')));
  assert.equal(row('l1').category_id, cat('Travel'));
});

test('a newer rule for the same words picks the fund (or none) from its start day', () => {
  const { add, cat, row, services } = setup();
  addStarbucks(add);
  const a = services.fundService.createFund({ name: 'A', monthly_amount: 1 });
  const b = services.fundService.createFund({ name: 'B', monthly_amount: 1 });
  // A fund-only rule for other words that also catches Starbucks, under the category rules.
  const coffee = services.ruleService.addRule(sheet('Star', null, b, true), TODAY).id;
  const old = services.ruleService.addRule(sheet('Starbucks', cat('Groceries'), a, true), TODAY).id;
  const layer = services.ruleService.changeRule(old, sheet('Starbucks', cat('Health'), null, false), TODAY).id;
  add('s4', '2026-12-10', 'Starbucks', 9, 'FOOD_AND_DRINK');
  services.ruleService.categorizeAllTransactions();
  // The fund-only rule still comes first; the category rules' layers only decide the rest.
  assert.equal(row('s4').fund_id, b);
  assert.equal(services.ruleService.getRulesWithCounts().find((r) => r.id === coffee)?.matches, 4);
  services.ruleService.deleteRule(coffee);
  assert.deepEqual([row('s1').fund_id, row('s4').fund_id], [a, null]);
  assert.deepEqual(
    services.ruleService.getRulesWithCounts().map((r) => [r.id, r.fund_id, r.matches]),
    [
      [layer, null, 1],
      [old, a, 3],
    ],
  );
});

test('Settings: new words with re-sort off are allowed when every past match was set by hand', () => {
  const { db, add, cat, row, services } = setup();
  addStarbucks(add);
  const a = services.fundService.createFund({ name: 'A', monthly_amount: 1 });
  const b = services.fundService.createFund({ name: 'B', monthly_amount: 1 });
  const g = services.ruleService.addRule(sheet('Starbucks', cat('Groceries'), null, true), TODAY).id;
  const f = services.ruleService.addRule(sheet('Starbucks', null, a, true), TODAY).id;
  for (const t of ['s1', 's2', 's3']) {
    services.transactionService.changeTransactionCategory(t, { category_id: cat('Health') }, TODAY);
    services.transactionService.changeTransactionFund(t, { fund_id: b }, TODAY);
  }
  const rows = ['s1', 's2', 's3'].map(row);
  services.ruleService.changeRule(g, sheet('Starbucks Reserve', cat('Groceries'), null, false), TODAY);
  services.ruleService.changeRule(f, sheet('Starbucks Reserve', null, a, false), TODAY);
  assert.deepEqual(
    rulesNow(db).map((r) => [r.id, r.pattern, r.starts_on]),
    [
      [g, 'Starbucks Reserve', TODAY],
      [f, 'Starbucks Reserve', TODAY],
    ],
  );
  assert.deepEqual(['s1', 's2', 's3'].map(row), rows);
});

test("Settings: new words with re-sort off are refused when the rule still picks past ones' fund", () => {
  const { db, add, cat, row, services } = setup();
  addStarbucks(add);
  const a = services.fundService.createFund({ name: 'A', monthly_amount: 1 });
  const id = services.ruleService.addRule(sheet('Starbucks', cat('Groceries'), a, true), TODAY).id;
  // Every past category set by hand; the rule still gives them fund A.
  for (const t of ['s1', 's2', 's3']) {
    services.transactionService.changeTransactionCategory(t, { category_id: cat('Health') }, TODAY);
  }
  const before = rulesNow(db);
  const rows = ['s1', 's2', 's3'].map(row);
  assert.deepEqual(
    rows.map((r) => r.fund_id),
    [a, a, a],
  );
  assert.throws(
    () => services.ruleService.changeRule(id, sheet('Starbucks Reserve', cat('Groceries'), a, false), TODAY),
    /move past transactions/,
  );
  assert.deepEqual(rulesNow(db), before);
  assert.deepEqual(['s1', 's2', 's3'].map(row), rows);
});
