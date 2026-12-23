import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { CARD_PAYMENT_CODE } from '../../src/config/constants.ts';
import { addDays, addMonths } from '../../src/utils/dates.ts';
import { round2 } from '../../src/utils/money.ts';
import { buildTestWiring } from '../wiring.ts';
import type { PaycheckPeriod } from '../../../shared/types/paycheck-plan.ts';

const TODAY = '2026-12-09';
const MONTHS = [-5, -4, -3, -2, -1, 0].map((m) => addMonths('2026-12-01', m).slice(0, 7));

type Txn = { date: string; name: string; amount: number; account?: string; primary?: string; detailed?: string };

const monthly = (day: string, name: string, amount: number, primary = 'GENERAL_SERVICES'): Txn[] =>
  MONTHS.map((m) => ({ date: `${m}-${day}`, name, amount, primary }));
const pay = (days = ['01', '15'], amount = -2000): Txn[] =>
  days.flatMap((d) => monthly(d, 'ACME PAYROLL', amount, 'INCOME'));

// Checking with `balance`, and one card. Nothing repeats but what's in `txns`, and nothing after `today` is in yet.
function setup(txns: Txn[], { balance = 3000, today = TODAY }: { balance?: number; today?: string } = {}) {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('i', 'x', 'Bank')").run();
  db.prepare(
    `INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, balance_available)
    VALUES ('chk', 'i', 'Checking', 'depository', 'checking', :balance, :balance),
           ('card', 'i', 'Card', 'credit', 'credit card', 900, NULL)`,
  ).run({ balance });
  const insert = db.prepare(
    `INSERT INTO transactions (transaction_id, account_id, date, name, amount, plaid_category_primary, plaid_category_detailed)
    VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  txns.forEach((t, i) => {
    if (t.date <= today)
      insert.run(`t${i}`, t.account ?? 'chk', t.date, t.name, t.amount, t.primary ?? null, t.detailed ?? null);
  });
  const { services } = buildTestWiring(db);
  services.ruleService.categorizeAllTransactions();
  return { db, ...services, getPlan: () => services.paycheckPlanService.getPaycheckPlan(today) };
}

// What a period's rows come to, which has to be what it says is left (or short).
const addUp = (p: PaycheckPeriod): number =>
  round2(
    p.balance +
      p.income.reduce((s, i) => s + i.amount, 0) +
      p.kept_before -
      p.bills_total -
      p.everyday -
      p.cushion -
      p.set_aside -
      p.funds -
      p.keep,
  );
const assertAddsUp = (periods: PaycheckPeriod[]): void => {
  for (const p of periods) assert.ok(Math.abs(addUp(p) - round2(p.left - p.short)) <= 0.03, `${p.from}: ${addUp(p)}`);
};

test('each paycheck covers the bills up to and including the next payday', () => {
  const { getPlan } = setup([...pay(), ...monthly('15', 'POWER CO', 200), ...monthly('01', 'LANDLORD', 900)]);
  const plan = getPlan();
  assert.deepEqual(
    plan.periods.map((p) => [p.from, p.to, p.bills.map((b) => b.name)]),
    [
      [TODAY, '2026-12-15', ['POWER CO']],
      ['2026-12-15', '2027-01-01', ['LANDLORD']],
      ['2027-01-01', '2027-01-15', ['POWER CO']],
    ],
  );
  const [now, first, second] = plan.periods;
  assert.deepEqual([now.balance, now.cushion, now.left], [3000, 100, 2700]);
  assert.deepEqual([first.balance, first.cushion, first.left], [0, 0, 1100]);
  assert.deepEqual(first.income, [{ name: 'ACME PAYROLL', amount: 2000, date: '2026-12-15' }]);
  assert.equal(second.left, 1800);
  assert.equal(plan.shortage, null);
  assertAddsUp(plan.periods);
});

test("a paycheck keeps what a later one can't cover, and says for which bill", () => {
  // The Dec 15 paycheck has a $2,600 bill due Jan 1, so the money in checking helps.
  const { getPlan } = setup([...pay(), ...monthly('01', 'LANDLORD', 2600), ...monthly('28', 'GYM', 50)]);
  const { periods, shortage } = getPlan();
  assert.deepEqual([periods[0].keep, periods[0].keep_for], [650, { name: 'LANDLORD', date: '2027-01-01' }]);
  assert.equal(periods[1].kept_before, 650);
  // The Jan 1 paycheck has no bills of its own, so it is what helps with Feb 1.
  assert.equal(periods[2].keep, 650);
  assert.equal(periods[0].left, 3000 - 100 - 650);
  assert.equal(shortage, null);
  assertAddsUp(periods);
});

test('a shortage says how much, by when and the biggest bill, and nothing is left to use', () => {
  const { getPlan } = setup([...pay(), ...monthly('12', 'LANDLORD', 900), ...monthly('11', 'GYM', 50)], {
    balance: 600,
  });
  const { shortage, periods } = getPlan();
  assert.deepEqual(shortage, {
    amount: 450,
    date: '2026-12-12',
    bill: { name: 'LANDLORD', amount: 900, date: '2026-12-12' },
  });
  assert.deepEqual([periods[0].short, periods[0].left], [450, 0]);
  assert.equal(periods[1].kept_before, -450);
  assertAddsUp(periods);
});

test("pay that is late isn't counted, but is no shortage in its first days", () => {
  const txns = [...pay(['01', '15']).filter((t) => t.date < '2026-12-01'), ...monthly('08', 'LANDLORD', 900)].filter(
    (t) => t.date < '2026-12-01',
  );
  const early = setup(txns, { balance: 500, today: '2026-12-03' }).getPlan();
  assert.deepEqual(early.awaited, [{ name: 'ACME PAYROLL', amount: 2000, date: '2026-12-01' }]);
  assert.equal(early.shortage, null);
  assert.equal(early.periods[0].balance, 500);
  assert.deepEqual(early.periods[0].income, []);
  assert.equal(early.periods[0].left, 0);
  assert.equal(early.periods[0].to, '2026-12-15');

  const late = setup(txns, { balance: 500, today: '2026-12-05' }).getPlan();
  assert.equal(late.shortage?.amount, 500);
});

test("this month's sinking-fund amounts come after bills, and what doesn't fit moves to the next paycheck", () => {
  const { fundService, budgetSettingsService, getPlan } = setup(pay(), { balance: 400 });
  fundService.createFund({ name: 'Car', target_amount: 5000, due_date: '2027-06-01', monthly_amount: 1000 });
  budgetSettingsService.saveBudgetSettings({ fundMoneyPlace: 'savings' });
  const { periods } = getPlan();
  assert.deepEqual(
    periods.map((p) => [p.funds, p.left]),
    [
      [300, 0],
      [700, 1300],
      [1000, 1000],
    ],
  );
  assertAddsUp(periods);
});

test('money already in sinking funds is kept out unless it is in savings', () => {
  const { fundService, budgetSettingsService, getPlan } = setup(pay(), { balance: 1000 });
  fundService.createFund({ name: 'Trip', starting_balance: 1500 });
  const asked = getPlan();
  assert.deepEqual(asked.fund_money, { place: 'ask', balance: 1500 });
  assert.deepEqual(asked.set_aside, { funds: 1500, rollover: 0, missing: 600 });
  assert.deepEqual(
    asked.periods.map((p) => [p.set_aside, p.left]),
    [
      [900, 0],
      [600, 1400],
      [0, 2000],
    ],
  );
  assertAddsUp(asked.periods);
  // Short of what is set aside is not short for bills.
  assert.equal(asked.shortage, null);

  budgetSettingsService.saveBudgetSettings({ fundMoneyPlace: 'checking' });
  assert.deepEqual(getPlan().periods, asked.periods);
  budgetSettingsService.saveBudgetSettings({ fundMoneyPlace: 'somewhere' });
  assert.equal(getPlan().fund_money.place, 'checking');
  budgetSettingsService.saveBudgetSettings({ fundMoneyPlace: 'savings' });
  assert.deepEqual(getPlan().set_aside, { funds: 0, rollover: 0, missing: 0 });
  assert.equal(getPlan().periods[0].left, 900);
});

test("a bill a sinking fund pays counts for what the fund can't cover", () => {
  const { db, fundService, budgetSettingsService, getPlan } = setup([...pay(), ...monthly('12', 'INSURANCE CO', 300)]);
  budgetSettingsService.saveBudgetSettings({ fundMoneyPlace: 'savings' });
  assert.equal(getPlan().periods[0].bills_total, 300);
  // Five bills are in already, and the fund has $200 left after them.
  const paid = db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE name = 'INSURANCE CO'").get() as { n: number };
  const fund = fundService.createFund({ name: 'Insurance', starting_balance: paid.n * 300 + 200 });
  db.prepare("UPDATE transactions SET fund_id = ?, fund_source = 'user' WHERE name = 'INSURANCE CO'").run(fund);
  const { periods } = getPlan();
  assert.deepEqual(periods[0].bills, [
    { name: 'INSURANCE CO', amount: 100, date: '2026-12-12', type: 'bill', late: false },
  ]);
  // The fund is empty by then, so the next one counts in full.
  assert.equal(periods[2].bills_total, 300);
  assertAddsUp(periods);
});

test('fund money spent on a card is kept out until the card is paid', () => {
  const payments = MONTHS.slice(0, 5).flatMap((m, i): Txn[] => {
    const out = {
      date: `${m}-20`,
      name: 'CARD AUTOPAY',
      amount: 500 + i,
      primary: 'LOAN_PAYMENTS',
      detailed: CARD_PAYMENT_CODE,
    };
    return [out, { ...out, date: `${m}-21`, amount: -out.amount, account: 'card' }];
  });
  const { db, fundService, getPlan } = setup([
    ...pay(),
    ...payments,
    { date: '2026-11-10', name: 'TIRE SHOP', amount: 80, account: 'card' },
    { date: '2026-12-02', name: 'BODY SHOP', amount: 250, account: 'card' },
  ]);
  const fund = fundService.createFund({ name: 'Car', starting_balance: 330 });
  db.prepare("UPDATE transactions SET fund_id = ?, fund_source = 'user' WHERE name LIKE '% SHOP'").run(fund);
  const plan = getPlan();
  assert.equal(plan.fund_money.balance, 0);
  // Only what came after the last payment.
  assert.equal(plan.set_aside.funds, 250);
  assert.deepEqual(plan.cards, { owed: 900, usual_payment: 503 });
  assert.equal(plan.periods[1].bills[0].type, 'card');
});

test('a one-time fund that paid its cost needs no more', () => {
  const { db, fundService } = setup([{ date: '2026-12-04', name: 'AIRLINE', amount: 600 }]);
  const fund = fundService.createFund({
    name: 'Trip',
    target_amount: 600,
    due_date: '2026-12-05',
    starting_balance: 600,
  });
  db.prepare("UPDATE transactions SET fund_id = ?, fund_source = 'user' WHERE name = 'AIRLINE'").run(fund);
  assert.deepEqual(fundService.getFundNeeds(TODAY, 3), []);
});

test('without a regular card payment, fund money on a card is kept out up to what is owed on it', () => {
  const { db, fundService, getPlan } = setup([
    ...pay(),
    { date: '2026-12-02', name: 'BODY SHOP', amount: 800, account: 'card' },
  ]);
  const fund = fundService.createFund({ name: 'Car', starting_balance: 800 });
  db.prepare("UPDATE transactions SET fund_id = ?, fund_source = 'user' WHERE name = 'BODY SHOP'").run(fund);
  assert.equal(getPlan().set_aside.funds, 800);
  db.exec("UPDATE accounts SET balance_current = 150 WHERE account_id = 'card'");
  assert.equal(getPlan().set_aside.funds, 150);
  // A pending charge isn't in the balance yet, but is owed.
  db.exec("UPDATE accounts SET balance_current = 0 WHERE account_id = 'card'");
  db.exec("UPDATE transactions SET pending = 1 WHERE name = 'BODY SHOP'");
  assert.equal(getPlan().set_aside.funds, 800);
});

// A bill due Dec 12 that a fund has paid each month, with `held` left in the fund.
function setupFundBill(amount: number, held: number, balance: number) {
  const app = setup([...pay(), ...monthly('12', 'INSURANCE CO', amount)], { balance });
  const { n } = app.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE name = 'INSURANCE CO'").get() as {
    n: number;
  };
  const fund = app.fundService.createFund({
    name: 'Insurance',
    target_amount: amount,
    due_date: '2026-12-12',
    repeat_months: 1,
    starting_balance: n * amount + held,
  });
  app.db.prepare("UPDATE transactions SET fund_id = ?, fund_source = 'user' WHERE name = 'INSURANCE CO'").run(fund);
  return app;
}

test('a bill whose fund is not filled yet is a bill, and is not also set aside for', () => {
  const { getPlan } = setupFundBill(600, 0, 300);
  const { shortage, periods } = getPlan();
  assert.deepEqual([shortage?.amount, shortage?.date, shortage?.bill?.name], [400, '2026-12-12', 'INSURANCE CO']);
  assert.deepEqual([periods[0].bills_total, periods[0].funds, periods[0].short], [600, 0, 400]);
  assertAddsUp(periods);
});

test('a bill paid from a fund is a shortage when checking has less than the fund', () => {
  const { budgetSettingsService, getPlan } = setupFundBill(1500, 1500, 1000);
  const plan = getPlan();
  assert.deepEqual([plan.shortage?.amount, plan.shortage?.date], [600, '2026-12-12']);
  assert.equal(plan.set_aside.missing, 600);
  // From savings, the fund's own money pays it.
  budgetSettingsService.saveBudgetSettings({ fundMoneyPlace: 'savings' });
  assert.equal(getPlan().shortage, null);
});

test('a split bill counts in full, whatever fund it was linked to before', () => {
  const { db, getPlan } = setupFundBill(300, 300, 3000);
  assert.equal(getPlan().periods[0].bills_total, 0);
  const last = db
    .prepare("SELECT transaction_id AS id FROM transactions WHERE name = 'INSURANCE CO' ORDER BY date DESC LIMIT 1")
    .get() as { id: string };
  const category = db.prepare("SELECT id FROM categories WHERE kind = 'expense' LIMIT 1").get() as { id: number };
  for (const amount of [100, 200])
    db.prepare('INSERT INTO transaction_splits (transaction_id, category_id, amount) VALUES (?, ?, ?)').run(
      last.id,
      category.id,
      amount,
    );
  assert.equal(getPlan().periods[0].bills_total, 300);
});

test('sinking-fund amounts of a month without a payday come from the next one', () => {
  // Paid on the 1st, or the Friday before a weekend: Oct 30 for Nov 1, so November has no payday.
  const dates = ['2026-05-01', '2026-06-01', '2026-07-01', '2026-07-31', '2026-09-01', '2026-10-01'];
  const { fundService, budgetSettingsService, getPlan } = setup(
    dates.map((date) => ({ date, name: 'ACME PAYROLL', amount: -4000, primary: 'INCOME' })),
    { today: '2026-10-10' },
  );
  fundService.createFund({ name: 'House', monthly_amount: 500 });
  budgetSettingsService.saveBudgetSettings({ fundMoneyPlace: 'savings' });
  assert.deepEqual(
    getPlan().periods.map((p) => [p.from, p.funds]),
    [
      ['2026-10-10', 500],
      ['2026-10-30', 0],
      ['2026-12-01', 1000],
    ],
  );
});

test('checking that ends exactly at the low-balance amount is not short', () => {
  const { getPlan } = setup([...pay(), ...monthly('12', 'LANDLORD', 500.55)], { balance: 600.55 });
  assert.equal(getPlan().shortage, null);
});

test('what a rollover category is expected to have unspent stays kept out', () => {
  const { db, getPlan } = setup(pay());
  db.prepare("UPDATE categories SET monthly_budget = 310, rollover_since = '2026-12' WHERE name = 'Groceries'").run();
  // $310 left with 22 of 31 days to go: $220 of it is for the days left.
  assert.deepEqual(getPlan().set_aside, { funds: 0, rollover: 90, missing: 0 });
  db.prepare("UPDATE categories SET rollover_since = '2027-01' WHERE name = 'Groceries'").run();
  assert.equal(getPlan().set_aside.rollover, 0);
});

test('without a regular paycheck it plans two weeks, and without a checking account nothing', () => {
  const { db, getPlan } = setup(monthly('12', 'LANDLORD', 900));
  const plan = getPlan();
  assert.equal(plan.has_paydays, false);
  assert.deepEqual(
    plan.periods.map((p) => [p.from, p.to, p.bills_total, p.left]),
    [[TODAY, addDays(TODAY, 14), 900, 2000]],
  );
  db.exec("UPDATE accounts SET subtype = 'savings' WHERE account_id = 'chk'");
  const none = getPlan();
  assert.deepEqual([none.accounts, none.periods, none.shortage, none.set_aside.missing], [[], [], null, 0]);
});

test('fund needs: each month counts the one before as put in, and a due date takes the target out', () => {
  const { fundService } = setup([]);
  const needs = (id: number) =>
    fundService
      .getFundNeeds(TODAY, 4)
      .filter((n) => n.fund_id === id)
      .map((n) => [n.month, n.amount]);
  const once = fundService.createFund({ name: 'Trip', target_amount: 300, due_date: '2027-02-10' });
  assert.deepEqual(needs(once), [
    ['2026-12', 150],
    ['2027-01', 150],
  ]);
  const repeats = fundService.createFund({
    name: 'Tags',
    target_amount: 300,
    due_date: '2027-01-10',
    repeat_months: 3,
    starting_balance: 100,
  });
  assert.deepEqual(needs(repeats), [
    ['2026-12', 200],
    ['2027-02', 150],
    ['2027-03', 150],
  ]);
  const fixed = fundService.createFund({ name: 'Rainy day', target_amount: 250, monthly_amount: 100 });
  assert.deepEqual(needs(fixed), [
    ['2026-12', 100],
    ['2027-01', 100],
    ['2027-02', 100],
  ]);
  fundService.addFundContribution(fixed, { amount: 60 }, TODAY);
  assert.deepEqual(needs(fixed)[0], ['2026-12', 40]);
});

test('a paycheck that came in gets one alert, with what is left to use', () => {
  const { db, alertService, budgetSettingsService } = setup(
    [...pay(), ...monthly('15', 'POWER CO', 200), ...monthly('28', 'LANDLORD', 2600)],
    { today: '2026-12-02' },
  );
  const getAlerts = (today: string) => alertService.checkAlerts(today).filter((a) => a.kind === 'paycheck');
  budgetSettingsService.saveBudgetSettings({ paycheckAlertsEnabled: false });
  assert.deepEqual(getAlerts('2026-12-02'), []);
  budgetSettingsService.saveBudgetSettings({ paycheckAlertsEnabled: true });
  const [alert, ...others] = getAlerts('2026-12-02');
  assert.deepEqual(others, []);
  assert.deepEqual(
    [alert.key, alert.title, alert.body, alert.url],
    [
      'paycheck:2026-12-01',
      'Paycheck in: $2,100 left to use until Dec 15',
      'ACME PAYROLL. Bills until Dec 15 come to $200. Keep $600 for later (LANDLORD, due Dec 28).',
      '#/insights?view=bills&by=paycheck',
    ],
  );
  // Said once, and not days later.
  assert.deepEqual(getAlerts('2026-12-03'), []);
  db.exec("DELETE FROM alerts WHERE kind = 'paycheck'");
  assert.equal(getAlerts('2026-12-04').length, 1);
  db.exec("DELETE FROM alerts WHERE kind = 'paycheck'");
  assert.deepEqual(getAlerts('2026-12-05'), []);
});

test('the paycheck alert says when checking could be short before the next one', () => {
  const { alertService } = setup([...pay(), ...monthly('12', 'LANDLORD', 900)], {
    balance: 600,
    today: '2026-12-02',
  });
  const alert = alertService.checkAlerts('2026-12-02').find((a) => a.kind === 'paycheck');
  assert.equal(alert?.title, 'Paycheck in, but checking could be $400 short by Dec 12');
});

test('the paycheck alert sees a dip that starts before the next payday and gets deeper after it', () => {
  const partner = MONTHS.map((m) => ({ date: `${m}-08`, name: 'BETA CLINIC', amount: -300, primary: 'INCOME' }));
  const { alertService } = setup(
    [...pay(), ...partner, ...monthly('06', 'GYM', 400), ...monthly('13', 'LANDLORD', 800)],
    { balance: 150, today: '2026-12-02' },
  );
  const alert = alertService.checkAlerts('2026-12-02').find((a) => a.kind === 'paycheck');
  assert.equal(alert?.title, 'Paycheck in, but checking could be $350 short by Dec 6');
  assert.equal(alert?.body, 'ACME PAYROLL. The biggest bill by then is GYM ($400), due Dec 6.');
});

test("the paycheck alert names pay that isn't in yet, and only the payer of that day", () => {
  const partner = MONTHS.slice(0, 5).map((m) => ({
    date: `${m}-03`,
    name: 'BETA CLINIC',
    amount: -1500,
    primary: 'INCOME',
  }));
  const { alertService } = setup([...pay(), ...partner], { today: '2026-12-04' });
  const alert = alertService.checkAlerts('2026-12-04').find((a) => a.kind === 'paycheck');
  assert.equal(alert?.body, "ACME PAYROLL. BETA CLINIC ($1,500) isn't in yet and isn't counted.");

  const both = setup([...pay(), ...partner, { ...partner[0], date: '2026-12-03' }], { today: '2026-12-04' });
  const second = both.alertService.checkAlerts('2026-12-04').find((a) => a.kind === 'paycheck');
  assert.deepEqual([second?.key, second?.body], ['paycheck:2026-12-03', 'BETA CLINIC.']);
});

test("the paycheck alert waits while a new bank's history is loading", () => {
  const { alertService, historyLoadService } = setup(pay(), { today: '2026-12-02' });
  historyLoadService.startHistoryLoad('i');
  assert.ok(!alertService.checkAlerts('2026-12-02').some((a) => a.kind === 'paycheck'));
  historyLoadService.finishHistoryLoad('i');
  assert.ok(alertService.checkAlerts('2026-12-02').some((a) => a.kind === 'paycheck'));
});
