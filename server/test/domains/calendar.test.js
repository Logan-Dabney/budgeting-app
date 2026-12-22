import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { findLowBalance } from '../../src/domains/planning/calendar-service.ts';
import { addDays, addMonths } from '../../src/utils/dates.ts';
import { buildTestWiring } from '../wiring.ts';

const calendar = (db) => buildTestWiring(db).services.calendarService;

const TODAY = '2026-12-09';

// Paychecks on the 1st and 15th, rent on the 1st, Netflix on the 5th and a
// car payment on the 12th, for six months.
function setup(checking = 2000) {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('i', 'x', 'Bank')").run();
  db.prepare(
    `INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, balance_available)
    VALUES ('chk', 'i', 'Checking', 'depository', 'checking', ?, ?),
           ('sav', 'i', 'Savings', 'depository', 'savings', 5000, 5000)`,
  ).run(checking, checking);
  let n = 0;
  const add = (date, merchant, amount, primary) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount, plaid_category_primary)
      VALUES (?, 'chk', ?, ?, ?, ?, ?)`,
      )
      .run(`t${++n}`, date, merchant.toUpperCase(), merchant, amount, primary);
  for (let m = -6; m <= 0; m++) {
    const month = addMonths('2026-12-01', m).slice(0, 7);
    const on = (d) => `${month}-${String(d).padStart(2, '0')}`;
    const past = (d) => on(d) <= TODAY;
    if (past(1)) add(on(1), 'Acme Payroll', -2500, 'INCOME');
    if (past(15)) add(on(15), 'Acme Payroll', -2500, 'INCOME');
    if (past(1)) add(on(1), 'Maple Court', 1500, 'RENT_AND_UTILITIES');
    if (past(5)) add(on(5), 'Netflix', 17.99, 'ENTERTAINMENT');
    if (past(12)) add(on(12), 'Ford Credit', 400, 'LOAN_PAYMENTS');
    if (past(20)) add(on(20), 'Corner Cafe', 30 + m, 'FOOD_AND_DRINK');
  }
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  return db;
}

test('calendar puts paid and upcoming bills on their days', () => {
  const db = setup();
  const cal = calendar(db).getBillCalendar(TODAY, '2026-12');
  const day = (d) => cal.days.find((x) => x.date === `2026-12-${d}`);
  assert.equal(cal.days.length, 31);

  assert.deepEqual(
    day('01').items.map((x) => [x.name, x.type, x.status]),
    [
      ['Maple Court', 'bill', 'paid'],
      ['Acme Payroll', 'income', 'paid'],
    ],
  );
  assert.deepEqual(
    day('05').items.map((x) => [x.name, x.status]),
    [['Netflix', 'paid']],
  );
  assert.deepEqual(
    day('12').items.map((x) => [x.name, x.status, x.amount]),
    [['Ford Credit', 'upcoming', 400]],
  );
  assert.deepEqual(
    day('15').items.map((x) => [x.name, x.type]),
    [['Acme Payroll', 'income']],
  );

  assert.equal(cal.totals.bills_paid, 1517.99);
  assert.equal(cal.totals.bills_due, 400);
  assert.equal(cal.totals.income, 5000);

  // Past days have no projection; today and later do.
  assert.equal(day('08').balance, undefined);
  assert.equal(day('09').balance, 2000);
  assert.ok(day('12').low < day('11').low - 399);
  assert.equal(cal.low, null);
});

test('next month is projected, past months only show what was paid', () => {
  const db = setup();
  const jan = calendar(db).getBillCalendar(TODAY, '2027-01');
  assert.ok(jan.projected);
  const jan1 = jan.days[0];
  assert.deepEqual(jan1.items.map((x) => x.name).sort(), ['Acme Payroll', 'Maple Court']);
  assert.ok(typeof jan1.balance === 'number');
  assert.ok(jan.end_balance !== null);

  const oct = calendar(db).getBillCalendar(TODAY, '2026-10');
  assert.equal(oct.projected, false);
  assert.equal(oct.totals.bills_due, 0);
  assert.ok(oct.days.every((d) => d.balance === undefined));
  assert.equal(oct.days.find((d) => d.date === '2026-10-12').items[0].status, 'paid');

  const far = calendar(db).getBillCalendar(TODAY, '2027-06');
  assert.equal(far.projected, false);
});

test('a low balance before payday is found and explained', () => {
  const db = setup(300);
  const p = calendar(db).getBalanceProjection(TODAY, addDays(TODAY, 14));
  const low = findLowBalance(p, 100);
  assert.equal(low.starts, '2026-12-12');
  assert.equal(low.date, '2026-12-15'); // lowest just before the paycheck lands
  assert.ok(low.balance < 0, `low ${low.balance}`);
  assert.deepEqual(
    low.bills.map((b) => b.name),
    ['Ford Credit'],
  );
  assert.equal(low.payday.date, '2026-12-15');

  const cal = calendar(db).getBillCalendar(TODAY, '2026-12');
  assert.equal(cal.low.starts, '2026-12-12');
  assert.ok(cal.days.find((d) => d.date === '2026-12-12').below);
  assert.ok(!cal.days.find((d) => d.date === '2026-12-16').below);
});

test('low balance alert is raised once per dip and respects the setting', () => {
  const db = setup(300);
  const alerts = buildTestWiring(db).services.alertService;
  const first = alerts.checkAlerts(TODAY).filter((a) => a.kind === 'lowbalance');
  assert.equal(first.length, 1);
  assert.match(first[0].title, /^Checking could go \$\d+ negative around Dec 15$/);
  assert.match(first[0].body, /Ford Credit \(\$400\.00\) is due Dec 12\. Next paycheck Dec 15\./);
  assert.equal(first[0].url, '#/insights?view=bills&month=2026-12');
  assert.equal(
    alerts.checkAlerts(addDays(TODAY, 1)).filter((a) => a.kind === 'lowbalance').length,
    0,
    'not repeated the next day',
  );

  const db2 = setup(2000);
  const alerts2 = buildTestWiring(db2).services.alertService;
  assert.equal(alerts2.checkAlerts(TODAY).filter((a) => a.kind === 'lowbalance').length, 0);
  buildTestWiring(db2).services.budgetSettingsService.saveBudgetSettings({ lowBalanceAmount: 1700 });
  assert.equal(alerts2.checkAlerts(TODAY).filter((a) => a.kind === 'lowbalance').length, 1);
});

test('without a checking account there is no projection and no low-balance warning', () => {
  const db = openDatabase(':memory:');
  const cal = calendar(db).getBillCalendar(TODAY, '2026-12');
  assert.equal(cal.projected, false);
  assert.equal(cal.low, null);
  assert.deepEqual(cal.accounts, []);
  assert.ok(cal.days.every((d) => d.below === undefined));
});
