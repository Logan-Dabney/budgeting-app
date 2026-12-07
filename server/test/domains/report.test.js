import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, dataFor } from '../../src/db/index.ts';
import { monthlyReport, createMonthlyReportAlert } from '../../src/domains/insights/report.ts';
import { scheduledTick } from '../../src/jobs/scheduler.ts';
import { buildTestWiring } from '../wiring.ts';

function setup() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('i', 'x', 'Bank')").run();
  db.prepare(
    `INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, balance_available)
    VALUES ('chk', 'i', 'Checking', 'depository', 'checking', 2000, 2000),
           ('inv', 'i', 'Robinhood', 'investment', 'brokerage', 4000, NULL)`,
  ).run();
  let n = 0;
  const add = (date, merchant, amount, primary, detailed = null) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount,
      plaid_category_primary, plaid_category_detailed) VALUES (?, 'chk', ?, ?, ?, ?, ?, ?)`,
      )
      .run(`t${++n}`, date, merchant.toUpperCase(), merchant, amount, primary, detailed);
  for (const month of ['2026-08', '2026-09', '2026-10', '2026-11']) {
    add(`${month}-01`, 'Acme Payroll', -2500, 'INCOME');
    add(`${month}-15`, 'Acme Payroll', -2500, 'INCOME');
    add(`${month}-01`, 'Maple Court', 1500, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_RENT');
    add(`${month}-05`, 'Netflix', month === '2026-11' ? 17.99 : 15.49, 'ENTERTAINMENT');
    add(
      `${month}-${month === '2026-09' ? '04' : '10'}`,
      'King Soopers',
      month === '2026-11' ? 200 : 140 + Number(month.slice(5)) * 3,
      'FOOD_AND_DRINK',
      'FOOD_AND_DRINK_GROCERIES',
    );
  }
  // November: dining out jumps, one big purchase.
  add('2026-10-12', 'Chipotle', 100, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT');
  add('2026-11-12', 'Chipotle', 400, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT');
  add('2026-11-20', 'Apple Store', 900, 'GENERAL_MERCHANDISE');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();

  // Net worth at the end of October and November.
  const snap =
    db.prepare(`INSERT INTO net_worth_snapshots (date, cash, investments, other_assets, liabilities, net_worth)
    VALUES (?, ?, ?, 0, 0, ?)`);
  snap.run('2026-10-31', 1000, 3500, 4500);
  snap.run('2026-11-30', 2000, 4000, 6000);
  // Robinhood: $300 deposited and a $12 dividend in November.
  const inv =
    db.prepare(`INSERT INTO investment_transactions (investment_transaction_id, account_id, date, name, type, subtype, amount)
    VALUES (?, 'inv', ?, ?, ?, ?, ?)`);
  inv.run('d1', '2026-11-03', 'Deposit', 'cash', 'deposit', -300);
  inv.run('d2', '2026-11-20', 'VTI dividend', 'cash', 'dividend', -12);
  return db;
}

test('monthly report sums up a finished month', () => {
  const db = setup();
  const r = monthlyReport(dataFor(db), '2026-11');
  assert.equal(r.label, 'November');
  assert.equal(r.totals.income, 5000);
  assert.equal(r.totals.spent, 1500 + 17.99 + 200 + 400 + 900);
  assert.equal(r.totals.leftover, 1982.01);
  assert.equal(r.totals.saved_pct, Math.round((r.totals.leftover / 5000) * 100));
  // Rent and Netflix are bills; the rest is everyday spending.
  assert.equal(r.totals.bills, 1517.99);
  assert.equal(r.totals.everyday, 1500);
  assert.equal(r.previous.label, 'October');
  assert.equal(r.previous.spent, 1500 + 15.49 + 170 + 100);
  assert.equal(r.biggest[0].name, 'Apple Store');
  assert.equal(r.top_merchants[0].name, 'Maple Court');

  // Net worth and investments from the snapshots.
  assert.equal(r.net_worth.change, 1500);
  assert.equal(r.net_worth.start.date, '2026-10-31');
  assert.equal(r.investments.change, 500);
  assert.equal(r.investments.deposits, 300);
  assert.equal(r.investments.dividends, 12);
  assert.equal(r.investments.market_change, 200);

  // What changed: dining out quadrupled, Netflix went up.
  assert.ok(
    r.notable.some((n) => /Restaurants|Dining/.test(n.text) && n.kind === 'up'),
    JSON.stringify(r.notable),
  );
  assert.ok(r.notable.some((n) => n.kind === 'price' && /Netflix/.test(n.text)));

  // Leftover suggestions come from month end.
  assert.ok(r.leftover.amount > 0);
  assert.ok(r.leftover.suggestions.length > 0);
  assert.match(
    r.headline,
    /You brought in \$5,000 and spent \$3,018, keeping \$1,982 \(40%\)\. Net worth rose \$1,500\./,
  );
});

test('monthly report goes out once, on the 1st after the report hour', async () => {
  const db = setup();
  const sent = [];
  // Stands in for the push service: records what would go to the phones.
  const push = {
    sendAlerts: async (alerts) => {
      sent.push(...alerts);
      return { sent: alerts.length };
    },
  };
  const config = { timezone: 'America/Denver' };
  const { stores, services } = buildTestWiring(db);
  const tick = (now) =>
    scheduledTick({
      data: stores,
      alertService: services.alertService,
      pushService: push,
      budgetSettingsService: services.budgetSettingsService,
      config,
      now,
    });
  // Dec 1, 7 AM Denver: too early. (Dec 1 2026 is a Tuesday, so no digest either.)
  await tick(() => new Date('2026-12-01T14:00:00Z'));
  assert.equal(sent.length, 0);
  // 9:30 AM: sent, and only once.
  await tick(() => new Date('2026-12-01T16:30:00Z'));
  await tick(() => new Date('2026-12-01T17:30:00Z'));
  await tick(() => new Date('2026-12-02T17:30:00Z'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'report');
  assert.equal(sent[0].title, 'Your November report');
  assert.equal(sent[0].url, '#/report?month=2026-11');
  assert.match(sent[0].body, /Ideas for your \$1,982 leftover inside\./);
});

test('monthly report is late if the server was off on the 1st, and can be turned off', async () => {
  const db = setup();
  const sent = [];
  // Stands in for the push service: records what would go to the phones.
  const push = {
    sendAlerts: async (alerts) => {
      sent.push(...alerts);
      return { sent: alerts.length };
    },
  };
  const config = { timezone: 'America/Denver' };
  const { stores, services } = buildTestWiring(db);
  const tick = (now) =>
    scheduledTick({
      data: stores,
      alertService: services.alertService,
      pushService: push,
      budgetSettingsService: services.budgetSettingsService,
      config,
      now,
    });
  buildTestWiring(db).services.budgetSettingsService.saveBudgetSettings({ reportEnabled: false });
  await tick(() => new Date('2026-12-01T18:00:00Z'));
  assert.equal(sent.length, 0);
  buildTestWiring(db).services.budgetSettingsService.saveBudgetSettings({ reportEnabled: true });
  // Dec 2, early morning: the 1st was missed, so it goes now.
  await tick(() => new Date('2026-12-02T08:00:00Z'));
  assert.equal(sent.length, 1);
  // Dec 4: too late for November.
  const db2 = setup();
  const sent2 = [];
  const wired2 = buildTestWiring(db2);
  await scheduledTick({
    data: wired2.stores,
    alertService: wired2.services.alertService,
    budgetSettingsService: wired2.services.budgetSettingsService,
    config,
    pushService: { sendAlerts: async (a) => sent2.push(...a) },
    now: () => new Date('2026-12-04T18:00:00Z'),
  });
  assert.equal(sent2.length, 0);
});

test('no report for a month with nothing in it', () => {
  const db = openDatabase(':memory:');
  assert.deepEqual(createMonthlyReportAlert(dataFor(db), '2026-11'), []);
});
