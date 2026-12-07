import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, dataFor } from '../../src/db/index.ts';
import { detectRecurring, loadRecurring } from '../../src/domains/planning/recurring.ts';
import { cashForecast } from '../../src/domains/planning/forecast.ts';
import { recordNetWorth, netWorthHistory } from '../../src/domains/insights/networth.ts';
import { scheduledTick } from '../../src/jobs/scheduler.ts';
import { addDays, addMonths, localParts, weekStart } from '../../src/utils/dates.ts';
import { fakePush } from '../fakes.ts';
import { buildTestWiring } from '../wiring.ts';

const TODAY = '2026-12-09'; // a Wednesday

function setup() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('i', 'x', 'Bank')").run();
  db.prepare(
    `INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, balance_available)
    VALUES ('chk', 'i', 'Checking', 'depository', 'checking', 2000, 2000),
           ('sav', 'i', 'Savings', 'depository', 'savings', 5000, 5000),
           ('cc', 'i', 'Card', 'credit', 'credit card', 300, NULL),
           ('inv', 'i', 'Brokerage', 'investment', 'brokerage', 4000, NULL)`,
  ).run();
  let n = 0;
  const add = (date, merchant, amount, primary, detailed = null) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount,
      plaid_category_primary, plaid_category_detailed) VALUES (?, 'chk', ?, ?, ?, ?, ?, ?)`,
      )
      .run(`t${++n}`, date, merchant.toUpperCase(), merchant, amount, primary, detailed);
  return { db, add };
}

// Six months of history: paychecks on the 1st and 15th, Netflix (price went up),
// rent, a power bill that varies, and grocery runs that vary.
function seed({ db, add }) {
  for (let m = -6; m <= 0; m++) {
    const month = addMonths('2026-12-01', m).slice(0, 7);
    const on = (d) => `${month}-${String(d).padStart(2, '0')}`;
    const inPast = (d) => on(d) <= TODAY;
    if (inPast(1)) add(on(1), 'Acme Payroll', -2500, 'INCOME');
    if (inPast(15)) add(on(15), 'Acme Payroll', -2500, 'INCOME');
    if (inPast(1)) add(on(1), 'Maple Court', 1500, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_RENT');
    if (inPast(5)) add(on(5), 'Netflix', m >= -1 ? 17.99 : 15.49, 'ENTERTAINMENT');
    if (inPast(6)) add(on(6), 'Xcel Energy', 80 + ((m * 7) % 20), 'RENT_AND_UTILITIES');
    if (inPast(3)) add(on(3), 'King Soopers', 90 + ((m * 13) % 40), 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
    if (inPast(17)) add(on(17), 'King Soopers', 120 + ((m * 29) % 50), 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  }
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
}

test('date helpers', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(weekStart('2026-12-06'), '2026-11-30'); // Sunday belongs to the week starting Monday
  assert.equal(weekStart('2026-11-30'), '2026-11-30');
  const p = localParts('America/Denver', new Date('2026-12-07T02:30:00Z'));
  assert.equal(p.date, '2026-12-06');
  assert.equal(p.weekday, 'Sun');
  assert.equal(p.hour, 19);
});

test('finds subscriptions, bills and paychecks but not grocery runs', () => {
  const ctx = setup();
  seed(ctx);
  const { bills, income } = loadRecurring(dataFor(ctx.db), TODAY);
  const names = bills.map((b) => b.name);
  assert.ok(names.includes('Netflix'));
  assert.ok(names.includes('Maple Court'));
  assert.ok(names.includes('Xcel Energy'));
  assert.ok(!names.includes('King Soopers'));

  const netflix = bills.find((b) => b.name === 'Netflix');
  assert.equal(netflix.cadence, 'monthly');
  assert.equal(netflix.next_date, '2027-01-05');
  assert.deepEqual(netflix.price_change, { from: 15.49, to: 17.99, on: '2026-11-05' });

  const power = bills.find((b) => b.name === 'Xcel Energy');
  assert.equal(power.variable, true);
  assert.equal(power.price_change, null);

  assert.equal(income.length, 1);
  assert.equal(income[0].cadence, 'semimonthly');
  assert.equal(income[0].next_date, '2026-12-15');
});

test('a subscription that stopped is no longer listed', () => {
  const txns = ['2026-01-05', '2026-02-05', '2026-03-05', '2026-04-05'].map((date, i) => ({
    transaction_id: `x${i}`,
    date,
    merchant_name: 'Hulu',
    name: 'HULU',
    amount: 7.99,
    category: 'Entertainment',
    category_kind: 'expense',
  }));
  assert.equal(detectRecurring(txns, '2026-05-01').bills.length, 1);
  assert.equal(detectRecurring(txns, '2026-07-20').bills.length, 0);
});

test('cash forecast runs to the next paycheck', () => {
  const ctx = setup();
  seed(ctx);
  const f = cashForecast(dataFor(ctx.db), TODAY);
  assert.equal(f.start_balance, 2000);
  assert.deepEqual(f.accounts, ['Checking']);
  assert.equal(f.payday.date, '2026-12-15');
  assert.equal(f.end_date, '2026-12-15');
  // Groceries are the only everyday spending: last 90 days / 90.
  assert.ok(f.daily_spend > 2 && f.daily_spend < 6, `daily spend ${f.daily_spend}`);
  assert.equal(f.points.length, 7);
  assert.equal(f.points[0].balance, 2000);
  const last = f.points[f.points.length - 1];
  assert.ok(Math.abs(last.balance - (2000 - f.daily_spend * 6 + 2500)) < 0.1);
  assert.ok(f.low.balance < 2000);
});

test('alerts: near budget, large charge, no repeats, rent ignored', () => {
  const ctx = setup();
  seed(ctx);
  ctx.db.prepare("UPDATE categories SET monthly_budget = 140 WHERE name = 'Groceries'").run();
  ctx.db.prepare("UPDATE categories SET monthly_budget = 1500 WHERE name = 'Housing'").run();
  ctx.add('2026-12-08', 'Best Buy', 450, 'GENERAL_MERCHANDISE');
  ctx.add('2026-12-08', 'King Soopers', 40, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  buildTestWiring(ctx.db).services.ruleService.categorizeAllTransactions();
  const alerts = buildTestWiring(ctx.db).services.alertService;

  const first = alerts.checkAlerts(TODAY);
  const kinds = first.map((a) => `${a.kind}:${a.title}`);
  assert.ok(
    kinds.some((k) => k.startsWith('budget:Groceries is at')),
    kinds.join('\n'),
  );
  assert.ok(
    kinds.some((k) => k === 'large:Large charge: $450.00'),
    kinds.join('\n'),
  );
  assert.ok(!kinds.some((k) => k.includes('Housing')), 'rent alone should not alert');
  assert.ok(!kinds.some((k) => k.includes('$1,500')), 'rent is not a surprise large charge');

  assert.equal(alerts.checkAlerts(TODAY).length, 0, 'same alerts are not raised twice');

  ctx.add('2026-12-09', 'Trader Joes', 60, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  buildTestWiring(ctx.db).services.ruleService.categorizeAllTransactions();
  const second = alerts.checkAlerts(TODAY);
  assert.deepEqual(
    second.map((a) => a.title),
    ['Groceries is over budget'],
  );
});

test('weekly digest compares with a typical week and flags unusual charges', () => {
  const ctx = setup();
  seed(ctx);
  ctx.db.prepare("UPDATE categories SET monthly_budget = 300 WHERE name = 'Groceries'").run();
  ctx.add('2026-12-08', 'King Soopers', 400, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  ctx.add('2026-12-09', 'Apple Store', 250, 'GENERAL_MERCHANDISE');
  buildTestWiring(ctx.db).services.ruleService.categorizeAllTransactions();
  const d = buildTestWiring(ctx.db).services.alertService.getWeeklyDigest('2026-12-13');
  assert.deepEqual(d.week, { from: '2026-12-07', to: '2026-12-13' });
  assert.equal(d.spent, 650);
  assert.deepEqual(d.unusual.map((u) => u.name).sort(), ['Apple Store', 'King Soopers']);
  assert.ok(d.ahead_of_pace.some((c) => c.name === 'Groceries'));
  assert.ok(d.upcoming_bills.some((b) => b.name === 'Acme Payroll') === false, 'paychecks are not bills');
  assert.match(d.headline, /You spent \$650 this week/);
});

test('Sunday digest is sent once, only on Sunday evening', async () => {
  const ctx = setup();
  seed(ctx);
  const sent = [];
  // Stands in for the push service: records what would go to the phones.
  const push = {
    sendAlerts: async (alerts) => {
      sent.push(...alerts);
      return { sent: alerts.length };
    },
  };
  const { stores, services } = buildTestWiring(ctx.db);
  const config = { timezone: 'America/Denver' };
  const tick = (now) =>
    scheduledTick({
      data: stores,
      alertService: services.alertService,
      pushService: push,
      budgetSettingsService: services.budgetSettingsService,
      config,
      now,
    });
  // Saturday evening, then Sunday morning: nothing.
  await tick(() => new Date('2026-12-13T02:00:00Z'));
  await tick(() => new Date('2026-12-13T16:00:00Z'));
  assert.equal(sent.length, 0);
  // Sunday 6:30 PM Denver.
  await tick(() => new Date('2026-12-14T01:30:00Z'));
  await tick(() => new Date('2026-12-14T02:30:00Z'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'digest');
  assert.equal(sent[0].data.week.from, '2026-12-07');
  // The tick also records a net worth point for the day.
  assert.ok(ctx.db.prepare("SELECT 1 FROM net_worth_snapshots WHERE date = '2026-12-13'").get());
});

test('net worth adds accounts and subtracts debts', () => {
  const ctx = setup();
  recordNetWorth(dataFor(ctx.db), '2026-12-01');
  ctx.db.prepare("UPDATE accounts SET balance_current = 4500 WHERE account_id = 'inv'").run();
  recordNetWorth(dataFor(ctx.db), '2026-12-09');
  const h = netWorthHistory(dataFor(ctx.db), '2026-11-01');
  assert.equal(h.points.length, 2);
  assert.equal(h.points[0].net_worth, 2000 + 5000 + 4000 - 300);
  assert.equal(h.current.net_worth, 2000 + 5000 + 4500 - 300);
  assert.equal(h.change, 500);
});

test('push: sends to every phone and forgets ones that unsubscribed', async () => {
  const ctx = setup();
  const ins = ctx.db.prepare('INSERT INTO push_subscriptions (endpoint, subscription) VALUES (?, ?)');
  ins.run('https://push/a', JSON.stringify({ endpoint: 'https://push/a', keys: {} }));
  ins.run('https://push/b', JSON.stringify({ endpoint: 'https://push/b', keys: {} }));
  const push = fakePush({ 'https://push/b': 410 });
  const keys = { subject: 'mailto:me@example.com', publicKey: 'pub', privateKey: 'priv' };
  const config = { vapidSubject: keys.subject, vapidPublicKey: keys.publicKey, vapidPrivateKey: keys.privateKey };
  const result = await buildTestWiring(ctx.db, { push, config }).services.pushService.sendAlerts([
    { kind: 'large', title: 'Large charge', body: 'x', url: '#/activity' },
  ]);
  assert.equal(result.sent, 1);
  const delivered = push.sent.filter(([sub]) => sub.endpoint === 'https://push/a');
  assert.equal(JSON.parse(delivered[0][1]).title, 'Large charge');
  assert.deepEqual(delivered[0][2], keys);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n, 1);
});

test('next dates roll over month ends', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
});
