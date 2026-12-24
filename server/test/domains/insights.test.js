import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { detectRecurring } from '../../src/domains/planning/recurring-service.ts';
import { scheduledTick } from '../../src/jobs/scheduler.ts';
import { addDays, addMonths, localParts, weekStart } from '../../src/utils/dates.ts';
import { fakePush } from '../fakes.ts';
import { buildTestWiring, tickDeps } from '../wiring.ts';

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
  const { bills, income } = buildTestWiring(ctx.db).services.recurringService.getRecurring(TODAY);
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
  const f = buildTestWiring(ctx.db).services.forecastService.getCashForecast(TODAY);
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

test('cash forecast counts a bill due on payday, and agrees with the bill calendar', () => {
  const ctx = setup();
  seed(ctx);
  const { forecastService, calendarService } = buildTestWiring(ctx.db).services;
  // From the 16th the next paycheck is Jan 1, the day the rent is due.
  ctx.add('2026-12-15', 'Acme Payroll', -2500, 'INCOME');
  buildTestWiring(ctx.db).services.ruleService.categorizeAllTransactions();
  const f = forecastService.getCashForecast('2026-12-16');
  assert.equal(f.payday.date, '2027-01-01');
  assert.ok(f.events.some((e) => e.name === 'Maple Court' && e.date === '2027-01-01'));
  assert.equal(f.low.date, '2027-01-01');
  assert.ok(Math.abs(f.end_balance - (f.low.balance + 2500)) < 0.02);

  const days = calendarService.getBalanceProjection('2026-12-16', f.end_date).days;
  assert.deepEqual(
    f.points.map((p) => p.balance),
    days.map((d) => d.balance),
  );
  assert.equal(f.low.balance, Math.min(...days.map((d) => d.low)));
  // The chart is drawn from the points, so the low it warns about has to be in them.
  assert.equal(f.points.at(-1).low, f.low.balance);
});

test('cash forecast counts a late bill today, as the bill calendar does', () => {
  const ctx = setup();
  seed(ctx);
  const { forecastService, calendarService, recurringService } = buildTestWiring(ctx.db).services;
  // Netflix was due on the 5th and seed() added it, so take December's away.
  ctx.db.prepare("DELETE FROM transactions WHERE merchant_name = 'Netflix' AND date = '2026-12-05'").run();
  assert.equal(recurringService.getRecurring(TODAY).bills.find((b) => b.name === 'Netflix').overdue, true);
  const f = forecastService.getCashForecast(TODAY);
  assert.ok(f.events.some((e) => e.name === 'Netflix' && e.date === TODAY));
  const days = calendarService.getBalanceProjection(TODAY, f.end_date).days;
  assert.deepEqual(
    f.points.map((p) => p.balance),
    days.map((d) => d.balance),
  );
});

test('a bill whose charge is pending is paid, not late, in the forecast and the calendar', () => {
  const ctx = setup();
  seed(ctx);
  const { forecastService, calendarService, recurringService } = buildTestWiring(ctx.db).services;
  const before = forecastService.getCashForecast(TODAY);
  ctx.db.prepare("UPDATE transactions SET pending = 1 WHERE merchant_name = 'Netflix' AND date = '2026-12-05'").run();
  const netflix = recurringService.getRecurring(TODAY).bills.find((b) => b.name === 'Netflix');
  assert.equal(netflix.overdue, false);
  assert.equal(netflix.next_date, '2027-01-05');
  // Same bills, and the charge isn't everyday spending either.
  assert.deepEqual(forecastService.getCashForecast(TODAY), before);
  const item = calendarService
    .getBillCalendar(TODAY, '2026-12')
    .days.flatMap((d) => d.items)
    .filter((i) => i.name === 'Netflix');
  assert.deepEqual(
    item.map((i) => i.status),
    ['pending'],
  );
});

test('a pending bill comes off the current balance when the bank sends no available one', () => {
  const ctx = setup();
  seed(ctx);
  ctx.db.prepare("UPDATE accounts SET balance_available = NULL WHERE account_id = 'chk'").run();
  ctx.db
    .prepare("UPDATE transactions SET pending = 1 WHERE merchant_name = 'Maple Court' AND date = '2026-12-01'")
    .run();
  const f = buildTestWiring(ctx.db).services.forecastService.getCashForecast(TODAY);
  assert.equal(f.start_balance, 500);
  assert.ok(!f.events.some((e) => e.name === 'Maple Court'));
});

test('a pending bill is found when it is two charges on one day, or came after a skipped week', () => {
  const ctx = setup();
  for (const m of ['09', '10', '11', '12']) {
    ctx.add(`2026-${m}-08`, 'Verizon', 40, 'RENT_AND_UTILITIES');
    ctx.add(`2026-${m}-08`, 'Verizon', 40, 'RENT_AND_UTILITIES');
  }
  for (const day of ['11-10', '11-17', '11-24', '12-08'])
    ctx.add(`2026-${day}`, 'Piano Lessons', 100, 'GENERAL_SERVICES');
  ctx.db.prepare("UPDATE transactions SET pending = 1 WHERE date = '2026-12-08'").run();
  const { bills } = buildTestWiring(ctx.db).services.recurringService.getRecurring('2026-12-08');
  const next = (name) => bills.find((b) => b.name === name).next_date;
  assert.equal(next('Verizon'), '2027-01-08');
  assert.equal(next('Piano Lessons'), '2026-12-15');
});

test('cash forecast counts every paycheck that lands on payday', () => {
  const ctx = setup();
  seed(ctx);
  for (const m of ['09', '10', '11']) ctx.add(`2026-${m}-15`, 'Second Job', -1800, 'INCOME');
  buildTestWiring(ctx.db).services.ruleService.categorizeAllTransactions();
  const { forecastService, calendarService } = buildTestWiring(ctx.db).services;
  const f = forecastService.getCashForecast(TODAY);
  assert.equal(f.payday.date, '2026-12-15');
  assert.equal(f.events.filter((e) => e.type === 'income').length, 2);
  assert.equal(f.end_balance, calendarService.getBalanceProjection(TODAY, f.end_date).days.at(-1).balance);
});

test('alerts: near budget, large charge, no repeats, rent ignored', () => {
  const ctx = setup();
  seed(ctx);
  ctx.db.prepare("UPDATE categories SET monthly_budget = 140 WHERE name = 'Groceries'").run();
  ctx.db.prepare("UPDATE categories SET monthly_budget = 1500 WHERE name = 'Housing'").run();
  ctx.add('2026-12-08', 'Best Buy', 450, 'GENERAL_MERCHANDISE');
  ctx.add('2026-12-08', 'King Soopers', 40, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  buildTestWiring(ctx.db).services.ruleService.categorizeAllTransactions();
  const { alertService: alerts } = buildTestWiring(ctx.db).services;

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

test('alerts: each kind can be turned off, and turning one off keeps what is already in the bell', () => {
  const ctx = setup();
  seed(ctx);
  ctx.db.prepare("UPDATE categories SET monthly_budget = 140 WHERE name = 'Groceries'").run();
  ctx.add('2026-12-08', 'Best Buy', 450, 'GENERAL_MERCHANDISE');
  ctx.add('2026-12-08', 'King Soopers', 40, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  const { services } = buildTestWiring(ctx.db);
  services.ruleService.categorizeAllTransactions();
  services.budgetSettingsService.saveBudgetSettings({
    budgetAlertsEnabled: false,
    largeAlertsEnabled: false,
    priceAlertsEnabled: false,
    lowBalanceAlertsEnabled: false,
  });
  assert.deepEqual(services.alertService.checkAlerts(TODAY), []);

  services.budgetSettingsService.saveBudgetSettings({ largeAlertsEnabled: true });
  assert.deepEqual(
    services.alertService.checkAlerts(TODAY).map((a) => a.kind),
    ['large'],
  );
  services.budgetSettingsService.saveBudgetSettings({ largeAlertsEnabled: false });
  services.alertService.checkAlerts(TODAY);
  assert.deepEqual(
    services.alertService.getAlertInbox('owner', 50).alerts.map((a) => a.kind),
    ['large'],
    'turning a kind off does not remove alerts already raised',
  );
});

test('alerts: a new subscription is announced once, an old one never', () => {
  const ctx = setup();
  seed(ctx);
  // Found at its third charge, today; the first was 61 days ago.
  for (const date of ['2026-10-09', '2026-11-09', '2026-12-09']) ctx.add(date, 'Spotify', 11.99, 'ENTERTAINMENT');
  const { services } = buildTestWiring(ctx.db);
  services.ruleService.categorizeAllTransactions();

  const subs = services.alertService.checkAlerts(TODAY).filter((a) => a.kind === 'subscription');
  // Netflix and the others started six months ago, so only Spotify counts.
  assert.deepEqual(
    subs.map((a) => a.title),
    ['New subscription: Spotify'],
  );
  assert.equal(subs[0].body, '$11.99 monthly, next on Jan 9.');
  assert.equal(services.alertService.checkAlerts(TODAY).length, 0, 'announced once');

  // First charged more than 100 days back: not new, no alert.
  const late = setup();
  seed(late);
  for (const date of ['2026-08-20', '2026-09-20', '2026-10-20', '2026-11-20'])
    late.add(date, 'Hulu', 7.99, 'ENTERTAINMENT');
  const lateServices = buildTestWiring(late.db).services;
  lateServices.ruleService.categorizeAllTransactions();
  assert.ok(!lateServices.alertService.checkAlerts(TODAY).some((a) => a.kind === 'subscription'));
});

test('alerts: refunds over the threshold, not paychecks, transfers or pending ones', () => {
  const ctx = setup();
  seed(ctx);
  ctx.add('2026-12-08', 'Best Buy', -129.99, 'GENERAL_MERCHANDISE'); // a return
  ctx.add('2026-12-08', 'Target', -4.5, 'GENERAL_MERCHANDISE'); // under the $10 default
  ctx.add('2026-12-08', 'Old Navy', -60, 'GENERAL_MERCHANDISE'); // made pending below
  ctx.add('2026-12-08', 'Savings', -300, 'TRANSFER_IN');
  ctx.add('2026-11-20', 'Amazon', -45, 'GENERAL_MERCHANDISE'); // too old
  ctx.db.prepare("UPDATE transactions SET pending = 1 WHERE merchant_name = 'Old Navy'").run();
  const { services } = buildTestWiring(ctx.db);
  services.ruleService.categorizeAllTransactions();

  const refunds = services.alertService.checkAlerts(TODAY).filter((a) => a.kind === 'refund');
  assert.deepEqual(
    refunds.map((a) => `${a.title} | ${a.body}`),
    ['Refund: $129.99 back | Best Buy · Shopping'],
  );

  services.budgetSettingsService.saveBudgetSettings({ refundAlertAmount: 3 });
  assert.deepEqual(
    services.alertService.checkAlerts(TODAY).map((a) => a.title),
    ['Refund: $4.50 back'],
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

test('weekly digest compares with nothing when there is nothing to compare with', () => {
  const { db } = setup();
  const d = buildTestWiring(db).services.alertService.getWeeklyDigest(TODAY);
  assert.equal(d.headline, 'You spent $0 this week (not counting bills).');
});

test('pay without a category is not negative spending in the weekly digest or the report', () => {
  const ctx = setup();
  ctx.add('2026-12-08', 'Corner Store', 100, 'GENERAL_MERCHANDISE');
  ctx.add('2026-12-09', 'Zelle', -2262, null);
  ctx.db.prepare("UPDATE categories SET monthly_budget = 500 WHERE name = 'Shopping'").run();
  const { ruleService, alertService, budgetService, monthlyReportService } = buildTestWiring(ctx.db).services;
  ruleService.categorizeAllTransactions();
  const d = alertService.getWeeklyDigest('2026-12-13');
  assert.equal(d.spent, 100);
  assert.match(d.headline, /^You spent \$100 this week.*\$400 left in this month's budget/);

  const report = monthlyReportService.getMonthlyReport('2026-12', '2027-01-01');
  assert.equal(report.totals.uncategorized_in, 2262);
  assert.match(report.headline, /spent -\$2,162.*\$2,262 came in without a category/);

  // Counted as income in Settings: nothing to point out.
  ctx.db.prepare("UPDATE categories SET kind = 'income' WHERE name = 'Uncategorized'").run();
  assert.equal(budgetService.getMonthSummary('2026-12').uncategorized_in, 0);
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
  const config = { timezone: 'America/Denver' };
  let now;
  const wiring = buildTestWiring(ctx.db, { config, now: () => now });
  const tick = (iso) => {
    now = new Date(iso);
    return scheduledTick({ ...tickDeps(wiring), pushService: push, getConfig: () => config });
  };
  // Saturday evening, then Sunday morning: nothing.
  await tick('2026-12-13T02:00:00Z');
  await tick('2026-12-13T16:00:00Z');
  assert.equal(sent.length, 0);
  // Sunday 6:30 PM Denver.
  await tick('2026-12-14T01:30:00Z');
  await tick('2026-12-14T02:30:00Z');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'digest');
  assert.equal(sent[0].data.week.from, '2026-12-07');
  // The tick also records a net worth point for the day.
  assert.ok(ctx.db.prepare("SELECT 1 FROM net_worth_snapshots WHERE date = '2026-12-13'").get());
});

test('net worth adds accounts and subtracts debts', () => {
  const ctx = setup();
  const { netWorthService: netWorth } = buildTestWiring(ctx.db).services;
  netWorth.recordNetWorth('2026-12-01');
  ctx.db.prepare("UPDATE accounts SET balance_current = 4500 WHERE account_id = 'inv'").run();
  netWorth.recordNetWorth('2026-12-09');
  const h = netWorth.getNetWorthHistory('2026-11-01');
  assert.equal(h.points.length, 2);
  assert.equal(h.points[0].net_worth, 2000 + 5000 + 4000 - 300);
  assert.equal(h.current.net_worth, 2000 + 5000 + 4500 - 300);
  assert.equal(h.change, 500);
  assert.deepEqual(h.accounts_added, [], 'when these came in is not known');
});

test('net worth names the accounts added since its first point, by day in your time zone', () => {
  const ctx = setup();
  const { stores, services } = buildTestWiring(ctx.db);
  const addedAt = (id, time) => stores.accounts.setAccountAddedAt(id, time);
  const added = () => services.netWorthService.getNetWorthHistory('2026-11-01').accounts_added;
  addedAt('inv', '2026-12-05 18:00:00');
  assert.deepEqual(added(), [], 'nothing to compare with yet');
  services.netWorthService.recordNetWorth('2026-12-01');
  const [name] = [ctx.db.prepare("SELECT name FROM accounts WHERE account_id = 'inv'").get().name];
  assert.deepEqual(added(), [{ name, date: '2026-12-05' }]);
  // 6 PM on December 1 in Denver is already the 2nd in UTC: that day's point has it.
  addedAt('inv', '2026-12-02 01:00:00');
  assert.deepEqual(added(), []);
});

test('push: sends to every phone and forgets ones that unsubscribed', async () => {
  const ctx = setup();
  const ins = ctx.db.prepare('INSERT INTO push_subscriptions (endpoint, person_id, subscription) VALUES (?, 1, ?)');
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
