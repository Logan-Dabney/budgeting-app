// Sinking funds: the monthly set-aside, groups, drawing a fund down by hand,
// by auto-rule and per split part, month end, the bill calendar, and syncs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import { encrypt } from '../../src/utils/crypto.ts';
import { ruleFields } from '../../src/domains/transactions/rule-service.ts';
import { flatFunds, nextDueDate } from '../../src/domains/funds/fund-service.ts';
import { fakePlaid } from '../fakes.ts';
import { PlaidError } from '../../src/clients/plaid/plaid-client.ts';

const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox', timezone: 'UTC' };
const TODAY = '2026-12-04';

function setup() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('i', ?, 'Bank')").run(
    encrypt('access', config.encryptionKey),
  );
  db.prepare(
    "INSERT INTO accounts (account_id, item_id, name, type, balance_current) VALUES ('a', 'i', 'Checking', 'depository', 2000)",
  ).run();
  const add = (id, date, name, amount, primary) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, amount, plaid_category_primary)
      VALUES (?, 'a', ?, ?, ?, ?)`,
      )
      .run(id, date, name, amount, primary);
  const cat = (name) => db.prepare('SELECT id FROM categories WHERE name = ?').get(name).id;
  add('pay', '2026-11-01', 'Paycheck', -3000, 'INCOME');
  add('dmv', '2026-11-12', 'STATE DMV REGISTRATION', 150, 'GOVERNMENT_AND_NON_PROFIT');
  add('oil', '2026-11-20', 'JIFFY LUBE 123', 80, 'TRANSPORTATION');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  return { db, add, cat };
}

const byName = (plan, name) => flatFunds(plan).find((f) => f.label === name);

test('the monthly set-aside spreads what is left over the months before it is due', () => {
  const { db } = setup();
  buildTestWiring(db).services.fundService.createFund({
    name: 'Christmas',
    target_amount: 600,
    due_date: '2027-12-15',
    repeat_months: 12,
  });
  buildTestWiring(db).services.fundService.createFund({
    name: 'Insurance',
    target_amount: 900,
    due_date: '2027-03-01',
    starting_balance: 300,
  });
  const plan = buildTestWiring(db).services.fundService.getFundPlan(TODAY);
  const xmas = byName(plan, 'Christmas');
  assert.equal(xmas.months_left, 12);
  assert.equal(xmas.monthly, 50);
  const ins = byName(plan, 'Insurance');
  // $600 to go, saved in Dec, Jan and Feb.
  assert.deepEqual([ins.balance, ins.need, ins.months_left, ins.monthly], [300, 600, 3, 200]);
  assert.equal(plan.totals.monthly, 250);

  // Money put in this month counts toward this month's set-aside, not next month's rate.
  buildTestWiring(db).services.fundService.addFundContribution(ins.id, { amount: 120 }, TODAY);
  const after = byName(buildTestWiring(db).services.fundService.getFundPlan(TODAY), 'Insurance');
  assert.deepEqual([after.balance, after.monthly, after.still_this_month], [420, 200, 80]);
});

test('a repeating fund rolls to its next due date; a fixed monthly amount wins', () => {
  assert.equal(nextDueDate({ due_date: '2026-03-31', repeat_months: 12 }, TODAY), '2027-03-31');
  assert.equal(nextDueDate({ due_date: '2026-01-31', repeat_months: 1 }, TODAY), '2026-12-31');
  assert.equal(nextDueDate({ due_date: '2026-03-31', repeat_months: 0 }, TODAY), '2026-03-31');
  const { db } = setup();
  buildTestWiring(db).services.fundService.createFund({ name: 'Maintenance', monthly_amount: 75 });
  buildTestWiring(db).services.fundService.createFund({ name: 'Old', target_amount: 100, due_date: '2026-06-01' });
  const plan = buildTestWiring(db).services.fundService.getFundPlan(TODAY);
  assert.equal(byName(plan, 'Maintenance').monthly, 75);
  const old = byName(plan, 'Old');
  assert.equal(old.past_due, true);
  assert.equal(old.monthly, 100);
});

test('groups sit inside a fund and add up; spending draws a group down', () => {
  const { db } = setup();
  const car = buildTestWiring(db).services.fundService.createFund({ name: 'Car', emoji: '🚗' });
  const reg = buildTestWiring(db).services.fundService.createFund({
    name: 'Registration',
    parent_id: car,
    target_amount: 150,
    due_date: '2027-11-15',
    repeat_months: 12,
    starting_balance: 150,
  });
  const maint = buildTestWiring(db).services.fundService.createFund({
    name: 'Maintenance',
    parent_id: car,
    monthly_amount: 50,
    starting_balance: 200,
  });
  assert.throws(
    () => buildTestWiring(db).services.fundService.createFund({ name: 'Tires', parent_id: maint }),
    /Groups can’t have groups/,
  );
  assert.throws(
    () => buildTestWiring(db).services.fundService.updateFund(car, { parent_id: reg }),
    /Groups can’t have groups|has groups/,
  );

  buildTestWiring(db).services.fundService.setTransactionFund('dmv', reg);
  buildTestWiring(db).services.fundService.setTransactionFund('oil', maint);
  const plan = buildTestWiring(db).services.fundService.getFundPlan(TODAY);
  const top = plan.funds.find((f) => f.id === car);
  assert.deepEqual(
    top.groups.map((g) => [g.name, g.balance]),
    [
      ['Maintenance', 120],
      ['Registration', 0],
    ],
  );
  assert.equal(top.total.balance, 120);
  assert.equal(top.total.monthly, 50 + Math.ceil(150 / 11));

  // Fund spending doesn't count against November's budget.
  const s = buildTestWiring(db).services.budgetService.getMonthSummary('2026-11');
  assert.equal(s.from_funds, 230);
  assert.equal(s.categories.find((c) => c.name === 'Transportation').spent, 0);
  assert.equal(s.categories.find((c) => c.name === 'Transportation').from_funds, 80);
  assert.equal(s.leftover, 3000);

  const activity = buildTestWiring(db).services.fundService.getFundActivity(car);
  assert.deepEqual(
    activity.map((a) => [a.kind, a.fund, a.amount]),
    [
      ['spending', 'Car › Maintenance', -80],
      ['spending', 'Car › Registration', -150],
    ],
  );

  // Deleting the fund frees its transactions.
  buildTestWiring(db).services.fundService.deleteFund(car);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM funds').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE fund_id IS NOT NULL').get().n, 0);
  assert.equal(buildTestWiring(db).services.budgetService.getMonthSummary('2026-11').from_funds, 0);
});

test('auto-rules pick the fund; one you set by hand stays; "auto" hands it back', () => {
  const { db, cat, add } = setup();
  const car = buildTestWiring(db).services.fundService.createFund({ name: 'Car maintenance', monthly_amount: 50 });
  buildTestWiring(db).services.ruleService.saveRule(
    ruleFields({ pattern: 'jiffy lube', category_id: cat('Transportation'), fund_id: car }, {}, TODAY),
  );
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  const row = (id) => db.prepare('SELECT fund_id, fund_source FROM transactions WHERE transaction_id = ?').get(id);
  assert.deepEqual({ ...row('oil') }, { fund_id: car, fund_source: 'rule' });

  buildTestWiring(db).services.fundService.setTransactionFund('oil', null); // "not from a fund"
  add('oil2', '2026-11-28', 'JIFFY LUBE 123', 40, 'TRANSPORTATION');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  assert.deepEqual({ ...row('oil') }, { fund_id: null, fund_source: 'user' });
  assert.deepEqual({ ...row('oil2') }, { fund_id: car, fund_source: 'rule' });

  buildTestWiring(db).services.fundService.setTransactionFund('oil', 'auto');
  assert.deepEqual({ ...row('oil') }, { fund_id: car, fund_source: 'rule' });
});

test('each part of a split can come from its own fund', () => {
  const { db, cat } = setup();
  const gifts = buildTestWiring(db).services.fundService.createFund({
    name: 'Christmas',
    target_amount: 500,
    due_date: '2026-12-20',
  });
  db.prepare(
    "INSERT INTO transactions (transaction_id, account_id, date, name, amount, plaid_category_primary) VALUES ('target', 'a', '2026-11-25', 'TARGET', 120, 'GENERAL_MERCHANDISE')",
  ).run();
  buildTestWiring(db).services.splitService.saveSplits('target', [
    { category_id: cat('Shopping'), amount: 90, fund_id: gifts },
    { category_id: cat('Groceries'), amount: 30 },
  ]);
  assert.throws(
    () =>
      buildTestWiring(db).services.splitService.saveSplits('target', [
        { category_id: cat('Shopping'), amount: 90, fund_id: 999 },
        { category_id: cat('Groceries'), amount: 30 },
      ]),
    /Unknown fund/,
  );
  const f = byName(buildTestWiring(db).services.fundService.getFundPlan(TODAY), 'Christmas');
  assert.equal(f.balance, -90);
  assert.equal(f.short, 90);
  const s = buildTestWiring(db).services.budgetService.getMonthSummary('2026-11');
  assert.equal(s.categories.find((c) => c.name === 'Shopping').spent, 0);
  assert.equal(s.categories.find((c) => c.name === 'Groceries').spent, 30);
});

test('month end tops up funds first, credits them, and undo takes it back', () => {
  const { db, add } = setup();
  const ins = buildTestWiring(db).services.fundService.createFund({
    name: 'Insurance',
    target_amount: 900,
    due_date: '2027-03-01',
  });
  const { suggestions } = buildTestWiring(db).services.allocationService.suggestAllocations('2026-11', {
    today: TODAY,
  });
  assert.equal(suggestions[0].type, 'fund');
  assert.equal(suggestions[0].target_id, ins);
  assert.equal(suggestions[0].amount, 300);
  assert.match(suggestions[0].reason, /^For December: \$0 of \$\d+ saved, due Mar 1, 2027/);
  // This month's own plan is for January; a month long past is for now.
  add('dec', '2026-12-01', 'Paycheck', -3000, 'INCOME');
  add('aug', '2026-08-01', 'Paycheck', -3000, 'INCOME');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  const fundReason = (month) =>
    buildTestWiring(db)
      .services.allocationService.suggestAllocations(month, { today: TODAY })
      .suggestions.find((x) => x.type === 'fund').reason;
  assert.match(fundReason('2026-12'), /^For January: \$0 of \$900 saved/);
  assert.match(fundReason('2026-08'), /^For December: \$0 of \$900 saved/);

  buildTestWiring(db).services.allocationService.applyAllocations(
    '2026-11',
    [{ type: 'fund', target_id: ins, label: 'Insurance', amount: 300 }],
    { today: TODAY },
  );
  let f = byName(buildTestWiring(db).services.fundService.getFundPlan(TODAY), 'Insurance');
  assert.deepEqual([f.balance, f.contributed_this_month, f.still_this_month], [300, 300, 0]);
  // Already covered for December: no suggestion now.
  assert.equal(
    buildTestWiring(db)
      .services.allocationService.suggestAllocations('2026-11', { today: TODAY })
      .suggestions.some((x) => x.type === 'fund'),
    false,
  );

  buildTestWiring(db).services.allocationService.undoAllocations('2026-11', { today: '2026-12-02' });
  // An older month's money goes to the month its suggestion names, so that month isn't asked for twice.
  const old = buildTestWiring(db).services.allocationService;
  old.applyAllocations('2026-08', [{ type: 'fund', target_id: ins, label: 'Insurance', amount: 300 }], {
    today: TODAY,
  });
  f = byName(buildTestWiring(db).services.fundService.getFundPlan(TODAY), 'Insurance');
  assert.deepEqual([f.contributed_this_month, f.still_this_month], [300, 0]);
  old.undoAllocations('2026-08', { today: '2026-12-02' });
  f = byName(buildTestWiring(db).services.fundService.getFundPlan(TODAY), 'Insurance');
  assert.equal(f.balance, 0);
  assert.throws(
    () =>
      buildTestWiring(db).services.allocationService.applyAllocations(
        '2026-11',
        [{ type: 'fund', target_id: 999, label: 'x', amount: 5 }],
        { today: TODAY },
      ),
    /no longer exists/,
  );
});

test('fund due dates show on the bill calendar without moving the balance', () => {
  const { db } = setup();
  buildTestWiring(db).services.fundService.createFund({
    name: 'Christmas',
    target_amount: 600,
    due_date: '2026-12-20',
    starting_balance: 450,
  });
  const cal = buildTestWiring(db).services.calendarService.getBillCalendar(TODAY, '2026-12');
  const day = cal.days.find((d) => d.date === '2026-12-20');
  const item = day.items.find((x) => x.type === 'fund');
  assert.deepEqual([item.name, item.amount, item.saved, item.status], ['Christmas', 600, 450, 'upcoming']);
  assert.equal(cal.totals.funds_due, 600);
  assert.equal(cal.totals.bills, 0);
});

test('a fund picked for a pending charge carries over when it posts', async () => {
  const { db } = setup();
  const car = buildTestWiring(db).services.fundService.createFund({ name: 'Car', monthly_amount: 50 });
  db.prepare(
    "INSERT INTO transactions (transaction_id, account_id, date, name, amount, pending) VALUES ('pend', 'a', '2026-12-01', 'TIRE SHOP', 400, 1)",
  ).run();
  buildTestWiring(db).services.fundService.setTransactionFund('pend', car);
  const plaid = fakePlaid({
    sync: {
      transactions: async () => ({
        added: [
          {
            transaction_id: 'posted',
            pending_transaction_id: 'pend',
            account_id: 'a',
            date: '2026-12-02',
            name: 'TIRE SHOP',
            amount: 400,
            pending: false,
          },
        ],
        modified: [],
        removed: [{ transaction_id: 'pend' }],
        next_cursor: 'c1',
        has_more: false,
      }),
      balances: async () => [],
      liabilities: async () => {
        throw new PlaidError('PRODUCTS_NOT_SUPPORTED', 'no');
      },
    },
  });
  const item = db.prepare("SELECT * FROM items WHERE item_id = 'i'").get();
  const r = await buildTestWiring(db, {
    plaid,
    config: { encryptionKey: config.encryptionKey },
  }).services.syncService.syncConnection(item, 'auto');
  assert.equal(r.error, undefined);
  const row = db.prepare("SELECT fund_id, fund_source FROM transactions WHERE transaction_id = 'posted'").get();
  assert.deepEqual({ ...row }, { fund_id: car, fund_source: 'user' });
});

test('API: funds, contributions, assigning a transaction and remembering it', async (t) => {
  const { db, cat } = setup();
  const now = () => new Date(`${TODAY}T12:00:00Z`);
  const app = createApp({ ...buildTestWiring(db, { config, now }), getConfig: () => config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  const call = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Passcode test-pass' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };

  assert.equal((await call('POST', '/api/funds', { name: '' })).status, 400);
  assert.equal((await call('POST', '/api/funds', { name: 'X', repeat_months: 5 })).status, 400);
  const car = (await call('POST', '/api/funds', { name: 'Car', emoji: '🚗' })).body.id;
  const created = await call('POST', '/api/funds', { name: 'Maintenance', parent_id: car, monthly_amount: 50 });
  assert.equal(created.status, 201);
  const maint = created.body.id;
  assert.equal(created.body.funds[0].groups[0].name, 'Maintenance');

  const put = await call('POST', `/api/funds/${maint}/contributions`, {
    amount: 100,
    note: 'Start',
    date: '2026-11-15',
  });
  assert.equal(put.status, 201);
  const out = await call('POST', `/api/funds/${maint}/contributions`, { amount: -20, date: '2026-11-16' });
  assert.equal(out.body.funds[0].groups[0].balance, 80);

  const assigned = await call('PUT', '/api/transactions/oil/fund', { fund_id: maint, remember: true });
  assert.equal(assigned.status, 200);
  assert.equal(assigned.body.fund, 'Car › Maintenance');
  assert.equal(assigned.body.rule.pattern, 'JIFFY LUBE 123');
  const rule = db.prepare('SELECT * FROM rules WHERE id = ?').get(assigned.body.rule.id);
  // No category rule existed, so it is a fund-only rule: it leaves categories alone.
  assert.deepEqual([rule.fund_id, rule.category_id], [maint, null]);

  const list = (await call('GET', '/api/transactions')).body;
  assert.equal(list.find((x) => x.transaction_id === 'oil').fund, 'Car › Maintenance');
  assert.equal((await call('PUT', '/api/transactions/oil/fund', { fund_id: 999 })).status, 400);

  const rules = await call('POST', '/api/rules', { pattern: 'dmv', category_id: cat('Transportation'), fund_id: 999 });
  assert.equal(rules.status, 400);

  const plan = (await call('GET', '/api/funds')).body;
  assert.equal(plan.funds[0].groups[0].balance, 0);
  const activity = (await call('GET', `/api/funds/${car}/activity`)).body;
  assert.deepEqual(activity.map((a) => a.kind).sort(), ['manual', 'manual', 'spending']);

  const suggestions = (await call('GET', '/api/months/2026-11/suggestions')).body.suggestions;
  assert.equal(suggestions[0].type, 'fund');
  assert.equal(suggestions[0].label, '🚗 Car › Maintenance');

  assert.equal((await call('DELETE', `/api/funds/${car}`)).status, 200);
  assert.equal((await call('GET', '/api/funds')).body.funds.length, 0);
});

test("carrying a fund to a posted charge: only a hand pick carries, and never over the posted one's own pick", () => {
  const { db } = setup();
  const { stores, services } = buildTestWiring(db);
  const funds = services.fundService;
  const car = funds.createFund({ name: 'Car' });
  const trip = funds.createFund({ name: 'Trip' });
  const add = (id) =>
    db
      .prepare(
        "INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES (?, 'a', '2026-12-01', 'X', 10)",
      )
      .run(id);
  for (const id of ['p1', 'posted1', 'p2', 'posted2']) add(id);
  funds.setTransactionFund('p1', car);
  funds.setTransactionFund('posted1', trip);
  stores.transactions.setTransactionFund('p2', car, 'rule');
  funds.carryFundsToPosted([
    { transaction_id: 'posted1', pending_transaction_id: 'p1' },
    { transaction_id: 'posted2', pending_transaction_id: 'p2' },
  ]);
  const fund = (id) => ({
    ...db.prepare('SELECT fund_id, fund_source FROM transactions WHERE transaction_id = ?').get(id),
  });
  assert.deepEqual(fund('posted1'), { fund_id: trip, fund_source: 'user' }, 'the posted charge keeps its own pick');
  assert.deepEqual(fund('posted2'), { fund_id: null, fund_source: null }, "a rule's choice does not carry");
});
