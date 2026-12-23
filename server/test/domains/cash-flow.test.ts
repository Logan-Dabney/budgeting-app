import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { findLowBalance } from '../../src/domains/planning/calendar-service.ts';
import { addDays, addMonths } from '../../src/utils/dates.ts';
import { CARD_PAYMENT_CODE } from '../../src/config/constants.ts';
import { buildTestWiring } from '../wiring.ts';

const TODAY = '2026-12-09';
const MONTHS = [-5, -4, -3, -2, -1, 0].map((m) => addMonths('2026-12-01', m).slice(0, 7));

type Txn = {
  date: string;
  name: string;
  amount: number;
  account?: string;
  primary?: string;
  detailed?: string;
  pending?: number;
};

// Checking with $3,000, savings and one card. Pay of $2,000 on the 1st and 15th, rent on the 3rd.
function setup(txns: Txn[], { available = 3000 as number | null } = {}) {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('i', 'x', 'Bank')").run();
  db.prepare(
    `INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, balance_available)
    VALUES ('chk', 'i', 'Checking', 'depository', 'checking', 3000, ?), ('sav', 'i', 'Savings', 'depository', 'savings', 5000, 5000),
           ('card', 'i', 'Card', 'credit', 'credit card', 900, NULL), ('card2', 'i', 'Card 2', 'credit', 'credit card', 0, NULL)`,
  ).run(available);
  const insert = db.prepare(
    `INSERT INTO transactions (transaction_id, account_id, date, name, amount, plaid_category_primary, plaid_category_detailed, pending)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const rent = MONTHS.map((m) => ({
    date: `${m}-03`,
    name: 'MAPLE COURT',
    amount: 1000,
    primary: 'RENT_AND_UTILITIES',
  }));
  [...rent, ...txns].forEach((t: Txn, i) => {
    if (t.date <= TODAY)
      insert.run(
        `t${i}`,
        t.account ?? 'chk',
        t.date,
        t.name,
        t.amount,
        t.primary ?? null,
        t.detailed ?? null,
        t.pending ?? 0,
      );
  });
  const { services } = buildTestWiring(db);
  services.ruleService.categorizeAllTransactions();
  return { db, ...services };
}

const pay = (amount = -2000, account = 'chk'): Txn[] =>
  MONTHS.flatMap((m) => [`${m}-01`, `${m}-15`]).map((date) => ({
    date,
    name: 'ACME PAYROLL',
    amount,
    account,
    primary: 'INCOME',
  }));
// $30 on the card every 5 days, with no two amounts alike.
const cardSpending = (account = 'card'): Txn[] =>
  Array.from({ length: 30 }, (_, i) => ({
    date: addDays(TODAY, -5 * i),
    name: 'CORNER MARKET',
    amount: 28 + (i % 5),
    account,
    primary: 'FOOD_AND_DRINK',
  }));
// What leaves checking, and the same amount on the card two days later.
const cardPayments = (days = ['20', '20', '20', '20', '20'], card: string | null = 'card'): Txn[] =>
  days.flatMap((d, i) => {
    const out = {
      date: `${MONTHS[i]}-${d}`,
      name: 'CARD AUTOPAY',
      amount: 500 + i * 10,
      primary: 'LOAN_PAYMENTS',
      detailed: CARD_PAYMENT_CODE,
    };
    return card
      ? [out, { ...out, date: addDays(out.date, 2), name: 'THANK YOU', amount: -out.amount, account: card }]
      : [out];
  });

test('a card paid every month counts as that payment, not as the spending on it', () => {
  const s = setup([...pay(), ...cardSpending(), ...cardPayments()]);
  const p = s.calendarService.getBalanceProjection(TODAY, '2026-12-31');
  assert.equal(p.daily_spend, 0, 'everything else is on the card');
  assert.deepEqual(
    p.events.map((e) => [e.date, e.name, e.amount, e.type]),
    [
      ['2026-12-15', 'ACME PAYROLL', 2000, 'income'],
      ['2026-12-20', 'CARD AUTOPAY', -530, 'card'],
    ],
  );
  assert.equal(p.days.at(-1)?.balance, 3000 + 2000 - 530);
  // The calendar lists it on its day, apart from the bills.
  const cal = s.calendarService.getBillCalendar(TODAY, '2026-12');
  assert.deepEqual(
    cal.days.find((d) => d.date === '2026-12-20')?.items.map((x) => [x.type, x.status, x.amount]),
    [['card', 'upcoming', 530]],
  );
  assert.equal(cal.totals.bills, 1000);
  // What the month spends still has card spending in it.
  assert.ok((s.forecastService.getMonthEndProjection(TODAY, { income: 0, spent: 0 }).everyday_spending ?? 0) > 100);
});

test('a bill charged to the card is in the card payment, so it counts once', () => {
  const streaming = MONTHS.map((m) => ({
    date: `${m}-11`,
    name: 'STREAMING',
    amount: 20,
    account: 'card',
    primary: 'ENTERTAINMENT',
  }));
  const s = setup([...pay(), ...streaming, ...cardPayments()]);
  const names = s.calendarService.getBalanceProjection(TODAY, '2026-12-31').events.map((e) => e.name);
  assert.deepEqual(names, ['ACME PAYROLL', 'CARD AUTOPAY']);
});

test('without a regular payment to every card, card spending counts day by day', () => {
  const daily = (txns: Txn[]) => {
    const s = setup([...pay(), ...txns]);
    const p = s.calendarService.getBalanceProjection(TODAY, '2026-12-31');
    assert.ok(!p.events.some((e) => e.type === 'card'));
    return p.daily_spend;
  };
  assert.ok(daily(cardSpending()) > 5, 'no payments at all');
  assert.ok(daily([...cardSpending(), ...cardPayments(['02', '28', '05', '25', '11'])]) > 5, 'paid now and then');
  assert.ok(daily([...cardSpending(), ...cardSpending('card2'), ...cardPayments()]) > 5, 'one card of two');
  assert.ok(daily([...cardSpending(), ...cardPayments(undefined, 'card2')]) > 5, 'the payments go to another card');
  assert.ok(daily([...cardSpending(), ...cardPayments(undefined, null)]) > 5, 'the payments go to a card not linked');
  const old = cardPayments().map((t) => ({ ...t, date: addDays(t.date, -90) }));
  assert.ok(daily([...cardSpending(), ...old]) > 5, 'the payments stopped');
});

test('a card payment not seen on its day counts today, and a pending one has been paid', () => {
  const late = cardPayments(['05', '05', '05', '05', '05']);
  const s = setup([...pay(), ...cardSpending(), ...late]);
  const first = s.calendarService.getBalanceProjection(TODAY, '2026-12-31').events[0];
  assert.deepEqual([first.date, first.type, first.late], [TODAY, 'card', true]);

  const pending = { ...late[0], date: '2026-12-08', amount: 740, pending: 1 };
  const s2 = setup([...pay(), ...cardSpending(), ...late, pending]);
  assert.ok(!s2.calendarService.getBalanceProjection(TODAY, '2026-12-31').events.some((e) => e.type === 'card'));
});

test('pay split between checking and savings: only checking’s part counts', () => {
  const s = setup([...pay(-1700), ...pay(-300, 'sav')]);
  assert.deepEqual(
    s.recurringService
      .getRecurring(TODAY)
      .income.map((i) => [i.account_id, i.amount])
      .sort(),
    [
      ['chk', 1700],
      ['sav', 300],
    ],
  );
  assert.equal(s.forecastService.getCashForecast(TODAY).payday?.amount, 1700);
  const income = s.calendarService.getBalanceProjection(TODAY, '2026-12-31').events.filter((e) => e.type === 'income');
  assert.deepEqual(
    income.map((e) => e.amount),
    [1700],
  );
});

test('pay that moved to another bank is still one paycheck', () => {
  const moved = pay().map((t) => (t.date < '2026-10-10' ? { ...t, account: 'sav' } : t));
  assert.deepEqual(
    setup(moved)
      .recurringService.getRecurring(TODAY)
      .income.map((i) => [i.account_id, i.occurrences]),
    [['chk', 11]],
  );
});

test('a pending paycheck counts once', () => {
  const early: Txn = { date: '2026-12-09', name: 'ACME PAYROLL', amount: -2400, primary: 'INCOME', pending: 1 };
  // Every 2 weeks, the next one due the 11th.
  const biweekly = Array.from({ length: 10 }, (_, i) => ({ ...pay()[0], date: addDays('2026-11-27', -14 * i) }));
  const incomeWith = (available: number | null) =>
    setup([...biweekly, early], { available })
      .calendarService.getBalanceProjection(TODAY, '2026-12-20')
      .events.filter((e) => e.type === 'income')
      .map((e) => e.date);
  assert.deepEqual(incomeWith(5400), [], 'the available balance already has it');
  assert.deepEqual(incomeWith(null), ['2026-12-11'], 'the current balance does not');
});

test('what a sinking fund paid for is not everyday spending', () => {
  const { db, fundService, forecastService } = setup([
    ...pay(),
    { date: '2026-11-20', name: 'NEW TIRES', amount: 900, primary: 'TRANSPORTATION' },
  ]);
  assert.equal(forecastService.getEverydaySpendPerDay(TODAY, []) > 10, true);
  const before = forecastService.getCashForecast(TODAY).daily_spend;
  const fund = fundService.createFund({ name: 'Car' });
  const { transaction_id: id } = db
    .prepare("SELECT transaction_id FROM transactions WHERE name = 'NEW TIRES'")
    .get() as {
    transaction_id: string;
  };
  fundService.setTransactionFund(id, fund);
  assert.equal(before, 10);
  assert.equal(forecastService.getCashForecast(TODAY).daily_spend, 0);
});

test('a payment to a card that isn’t linked still leaves checking', () => {
  const p = setup([...pay(), ...cardPayments(undefined, null)]).calendarService.getBalanceProjection(
    TODAY,
    '2026-12-31',
  );
  assert.deepEqual(
    p.events.filter((e) => e.type === 'card').map((e) => e.date),
    ['2026-12-20'],
  );
});

test('a monthly transfer to savings is not a card payment', () => {
  const saving = MONTHS.map((m) => ({
    date: `${m}-08`,
    name: 'TO SAVINGS',
    amount: 200,
    primary: 'TRANSFER_OUT',
    detailed: 'TRANSFER_OUT_SAVINGS',
  }));
  assert.deepEqual(setup([...pay(), ...saving]).recurringService.getRecurring(TODAY).card_payments, []);
});

test('pay that stopped is not expected, and regular money back from a shop is not pay', () => {
  const income = (txns: Txn[]) => setup(txns).recurringService.getRecurring(TODAY).income;
  assert.equal(income(pay().filter((t) => t.date < '2026-10-20')).length, 0);
  const refunds = pay().map((t, i) => ({
    ...t,
    name: 'CORNER MARKET',
    amount: i % 2 ? -20 : -26,
    primary: 'FOOD_AND_DRINK',
  }));
  assert.equal(income(refunds).length, 0);
});

test('a small pending deposit from an employer is not the paycheck', () => {
  const refund: Txn = { date: '2026-12-08', name: 'ACME PAYROLL', amount: -80, primary: 'INCOME', pending: 1 };
  assert.equal(setup([...pay(), refund]).forecastService.getCashForecast(TODAY).payday?.date, '2026-12-15');
});

test('monthly interest is not a payday', () => {
  const interest = MONTHS.map((m) => ({ date: `${m}-10`, name: 'INTEREST PAID', amount: -4, primary: 'INCOME' }));
  assert.equal(setup([...pay(), ...interest]).forecastService.getCashForecast(TODAY).payday?.date, '2026-12-15');
  const { events, days } = setup([...pay(), ...interest]).calendarService.getBalanceProjection(TODAY, '2026-12-31');
  assert.equal(findLowBalance({ events, days: days.slice(0, 2) }, 100000)?.payday?.date, '2026-12-15');
});
