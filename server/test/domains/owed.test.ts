// Money you're owed back: a part of a charge someone owes you, what pays it back, and what month
// end makes of both.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring, OWNER_ID } from '../wiring.ts';
import type { SplitPart } from '../../src/db/types/transaction-report.ts';

type Row = Record<string, unknown>;

function setUp() {
  const db = openDatabase(':memory:');
  db.exec(`INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('i', 'x', 'Bank');
    INSERT INTO accounts (account_id, item_id, name, type, balance_current) VALUES ('a', 'i', 'Checking', 'depository', 5000);`);
  const cat = (name: string) => (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number }).id;
  const add = (id: string, date: string, amount: number, category: string, pending = 0) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, amount, category_id, category_source, pending)
         VALUES (?, 'a', ?, ?, ?, ?, 'user', ?)`,
      )
      .run(id, date, id.toUpperCase(), amount, cat(category), pending);
  const wiring = buildTestWiring(db, { now: () => new Date('2027-01-15T12:00:00Z') });
  const { splitService, paybackService, budgetService, allocationService } = wiring.services;
  const dining = cat('Dining Out');
  /** Sam owes `owed` of a charge, in its own category; the rest is yours. Returns Sam's part's id. */
  const owe = (id: string, amount: number, owed: number, category = dining, fund_id: number | null = null) => {
    const parts = splitService.saveSplits(id, [
      ...(amount > owed ? [{ category_id: category, amount: amount - owed, fund_id }] : []),
      { category_id: category, amount: owed, owed_by: 'Sam', fund_id },
    ]);
    return parts.find((p) => p.owed_by)!.id;
  };
  const pay = (split: number, body: Row) => paybackService.addPayback(split, body, '2027-01-15');
  const spent = (month: string, category = 'Dining Out') =>
    budgetService.getMonthSummary(month).categories.find((c) => c.name === category)!.spent;
  const income = (month: string) => budgetService.getMonthSummary(month).income;
  const plan = (month: string) => allocationService.suggestAllocations(month, { today: '2027-01-15' });
  const partsOf = (id: string) =>
    wiring.stores.reports.transactions
      .getSplitPartsInOrder(id)
      .map((p: SplitPart) => [p.owed_by, p.amount, p.paid_back, p.counted]);
  return { db, cat, add, owe, pay, spent, income, plan, partsOf, dining, ...wiring };
}

const bad = (message: RegExp) => (err: unknown) => {
  assert.equal((err as { status: number }).status, 400);
  assert.match((err as Error).message, message);
  return true;
};

/** Dinner for $120 in November, $90 of it Sam's, who sends $90 in December. */
function dinner() {
  const s = setUp();
  s.add('pay-nov', '2026-11-01', -3000, 'Income');
  s.add('pay-dec', '2026-12-01', -3000, 'Income');
  s.add('dinner', '2026-11-20', 120, 'Dining Out');
  s.add('zelle', '2026-12-03', -90, 'Income');
  return { ...s, sam: s.owe('dinner', 120, 90) };
}

test('only your share counts, and what pays you back is not income', () => {
  const { spent, income, sam, pay, stores, partsOf } = dinner();
  assert.equal(spent('2026-11'), 30);
  assert.equal(income('2026-12'), 3090, 'not linked yet');
  assert.deepEqual(
    stores.reports.owed
      .getOpenOwedPartsOldestFirst()
      .map((p) => [p.name, p.owed_by, p.amount, p.paid_back, p.remaining]),
    [['DINNER', 'Sam', 90, 0, 90]],
  );

  const part = pay(sam, { transaction_id: 'zelle' });
  assert.deepEqual([part.paid_back, part.remaining], [90, 0]);
  assert.equal(spent('2026-11'), 30);
  assert.equal(income('2026-12'), 3000);
  assert.deepEqual(stores.reports.owed.getOpenOwedPartsOldestFirst(), []);
  assert.deepEqual(partsOf('dinner'), [
    [null, 30, 0, 30],
    ['Sam', 90, 90, 0],
  ]);

  // The same link from both sides.
  const ofCharge = stores.reports.owed.getPaybacksOfTransactionOldestFirst('dinner', OWNER_ID);
  assert.deepEqual(ofCharge, stores.reports.owed.getPaybacksOfTransactionOldestFirst('zelle', OWNER_ID));
  assert.deepEqual(
    ofCharge.map((p) => [p.owed_by, p.charge_id, p.transaction_id, p.payment_name, p.amount, p.date]),
    [['Sam', 'dinner', 'zelle', 'ZELLE', 90, '2026-12-03']],
  );
});

test('a payment can be partial, cover several charges, and leave the rest as money in', () => {
  const { add, owe, pay, income, services, sam, stores } = dinner();
  add('lunch', '2026-11-22', 40, 'Dining Out');
  const lunch = owe('lunch', 40, 40); // all of it
  add('big', '2026-12-05', -120, 'Income');

  assert.equal(pay(sam, { transaction_id: 'zelle', amount: 50 }).remaining, 40);
  assert.equal(income('2026-12'), 3000 + 40 + 120, 'the other $40 of it is still income');
  assert.throws(() => pay(sam, { transaction_id: 'zelle', amount: 5 }), bad(/already linked to this charge/));
  assert.throws(() => pay(lunch, { transaction_id: 'zelle', amount: 40.01 }), bad(/Only \$40\.00/));

  assert.equal(pay(lunch, { transaction_id: 'big' }).remaining, 0);
  assert.equal(pay(sam, { transaction_id: 'big' }).remaining, 0);
  assert.equal(income('2026-12'), 3000 + 40 + 40);
  assert.throws(() => pay(sam, { cash: true, amount: 1 }), bad(/already paid/));

  // Unlinked, it is owed and money in again.
  const [link] = stores.reports.owed.getPaybacksOfTransactionOldestFirst('lunch', OWNER_ID);
  assert.equal(services.paybackService.deletePayback(link.id).remaining, 40);
  assert.equal(income('2026-12'), 3000 + 40 + 80);
  assert.throws(() => services.paybackService.deletePayback(link.id), { status: 404 });
});

test('what can pay a charge back', () => {
  const { db, add, pay, services, sam, cat } = dinner();
  add('store', '2026-12-04', 20, 'Shopping');
  add('coming', '2026-12-04', -20, 'Income', 1);
  add('hidden', '2026-12-04', -20, 'Income');
  db.exec("UPDATE transactions SET hidden = 1 WHERE transaction_id = 'hidden'");
  add('halved', '2026-12-04', -20, 'Income');
  services.splitService.saveSplits('halved', [
    { category_id: cat('Income'), amount: -10 },
    { category_id: cat('Shopping'), amount: -10 },
  ]);
  assert.throws(() => pay(sam, { transaction_id: 'store' }), bad(/Only money that came in/));
  assert.throws(() => pay(sam, { transaction_id: 'coming' }), bad(/still pending/));
  assert.throws(() => pay(sam, { transaction_id: 'hidden' }), bad(/hidden/));
  assert.throws(() => pay(sam, { transaction_id: 'halved' }), bad(/split/));
  assert.throws(() => pay(sam, { transaction_id: 'nope' }), { status: 404 });
  assert.throws(() => pay(999, { transaction_id: 'zelle' }), { status: 404 });
  assert.throws(() => pay(sam, {}), bad(/Pick the payment/));
  assert.throws(() => pay(sam, { transaction_id: 'zelle', amount: 0 }), bad(/more than 0/));
  assert.throws(() => pay(sam, { cash: true, paid_on: 'soon' }), bad(/date/));

  // Your own part isn't owed.
  const mine = services.splitService.getSplitsOfTransactions(['dinner']).get('dinner')![0];
  assert.throws(() => pay(mine.id, { cash: true }), { status: 404 });

  // Once it pays something back, it can't be split.
  pay(sam, { transaction_id: 'zelle' });
  assert.throws(
    () =>
      services.splitService.saveSplits('zelle', [
        { category_id: cat('Income'), amount: -45 },
        { category_id: cat('Shopping'), amount: -45 },
      ]),
    bad(/pays back a charge/),
  );
});

test('stop expecting it: what never came is your spending, and a late payment still counts', () => {
  const { spent, sam, pay, services } = dinner();
  pay(sam, { cash: true, amount: 20, paid_on: '2026-11-25' });
  const closed = services.paybackService.setOwedClosed(sam, true, '2026-12-20');
  assert.deepEqual([closed.closed_on, closed.remaining], ['2026-12-20', 70]);
  assert.equal(spent('2026-11'), 100);
  assert.equal(services.paybackService.setOwedClosed(sam, true, '2027-01-02').closed_on, '2026-12-20');

  pay(sam, { transaction_id: 'zelle', amount: 70 });
  assert.equal(spent('2026-11'), 30);
  assert.throws(() => services.paybackService.setOwedClosed(sam, true, '2027-01-02'), bad(/already paid/));
  assert.equal(services.paybackService.setOwedClosed(sam, false, '2027-01-02').closed_on, null);
  assert.throws(() => services.paybackService.setOwedClosed(sam, 'yes', '2027-01-02'), bad(/true or false/));
});

test('saving a split keeps what someone owes you, even from an app that does not know about it', () => {
  const { services, partsOf, pay, sam, dining, cat, stores } = dinner();
  const save = (parts: unknown, removedOwed?: unknown) =>
    services.splitService.saveSplits('dinner', parts, { removedOwed });
  const ids = () => stores.reports.transactions.getSplitPartsInOrder('dinner').map((p) => p.id);
  const [mine] = ids();

  // An older app sends parts without ids, or removes the split.
  const old = [
    { category_id: dining, amount: 30 },
    { category_id: dining, amount: 90 },
  ];
  assert.throws(() => save(old), bad(/Sam owes you \$90\.00/));
  assert.throws(() => save([]), bad(/Sam owes you \$90\.00/));
  assert.deepEqual(partsOf('dinner'), [
    [null, 30, 0, 30],
    ['Sam', 90, 0, 0],
  ]);

  // An edit keeps the ids; owed_by left out stays.
  save([
    { id: mine, category_id: cat('Groceries'), amount: 40 },
    { id: sam, category_id: dining, amount: 80 },
  ]);
  assert.deepEqual(ids(), [mine, sam]);
  assert.deepEqual(partsOf('dinner')[1], ['Sam', 80, 0, 0]);

  // Paid back in part: it can't become less than that, yours, or go.
  pay(sam, { transaction_id: 'zelle', amount: 50 });
  const edit = (part: Row) => save([{ id: mine, category_id: dining, amount: 120 - Number(part.amount) }, part]);
  assert.throws(() => edit({ id: sam, category_id: dining, amount: 49.99 }), bad(/\$50\.00 .*less than that/));
  assert.throws(() => edit({ id: sam, category_id: dining, amount: 80, owed_by: null }), bad(/Unlink/));
  assert.throws(() => save([], [sam]), bad(/Unlink/));
  edit({ id: sam, category_id: dining, amount: 50 });
  assert.deepEqual(partsOf('dinner')[1], ['Sam', 50, 50, 0]);

  // Unlinked, it can go when that is said.
  for (const p of stores.reports.owed.getPaybacksOfTransactionOldestFirst('dinner', OWNER_ID))
    services.paybackService.deletePayback(p.id);
  assert.deepEqual(save([], [sam]), []);
  // Undo sends the parts as they were: their ids are gone, so they are new parts.
  save([
    { id: mine, category_id: dining, amount: 30, owed_by: null },
    { id: sam, category_id: dining, amount: 90, owed_by: 'Sam' },
  ]);
  assert.deepEqual(partsOf('dinner')[1], ['Sam', 90, 0, 0]);
  // Yours again, and then a plain split.
  const [a, b] = ids();
  save([
    { id: a, category_id: dining, amount: 30 },
    { id: b, category_id: dining, amount: 90, owed_by: null },
  ]);
  assert.deepEqual(save([]), []);
});

test("an id from another charge can't move its part", () => {
  const { add, services, sam, partsOf, dining } = dinner();
  add('lunch', '2026-11-22', 40, 'Dining Out');
  services.splitService.saveSplits('lunch', [{ id: sam, category_id: dining, amount: 40, owed_by: 'Lee' }]);
  assert.deepEqual(partsOf('dinner')[1], ['Sam', 90, 0, 0]);
  assert.deepEqual(partsOf('lunch'), [['Lee', 40, 0, 0]]);
});

test('what can be owed: a named part of spending', () => {
  const { add, services, cat, dining, sam } = dinner();
  const save = (id: string, parts: unknown) => () => services.splitService.saveSplits(id, parts);
  add('lunch', '2026-11-22', 40, 'Dining Out');
  add('back', '2026-11-23', -40, 'Dining Out');
  const all = { category_id: dining, amount: 40 };
  assert.throws(save('lunch', [all]), bad(/at least two/));
  assert.throws(save('lunch', [{ ...all, owed_by: ' ' }]), bad(/Who owes/));
  assert.throws(save('lunch', [{ ...all, owed_by: 7 }]), bad(/name/));
  assert.throws(save('lunch', [{ ...all, owed_by: 'x'.repeat(61) }]), bad(/60/));
  assert.throws(save('lunch', [{ ...all, category_id: cat('Income'), owed_by: 'Sam' }]), bad(/spending category/));
  assert.throws(save('back', [{ ...all, amount: -40, owed_by: 'Sam' }]), bad(/Only money you spent/));
  assert.throws(
    save('lunch', [
      { ...all, amount: 50, owed_by: 'Sam' },
      { ...all, amount: -10 },
    ]),
    bad(/a part of what you spent/),
  );

  // The category has to stay one, even once Sam's part is closed.
  services.paybackService.setOwedClosed(sam, true, '2026-12-20');
  assert.throws(
    () => services.categoryService.updateCategory(dining, { kind: 'transfer' }, { budgetFrom: '2026-12' }),
    bad(/stay a spending category/),
  );
  assert.throws(
    () => services.transactionService.changeTransactionCategory('dinner', { category_id: cat('Income') }, '2026-12-20'),
    bad(/spending category/),
  );
});

test('changing the category moves every part and keeps what is owed; without one it still ends the split', () => {
  const { services, partsOf, pay, sam, cat, spent, add } = dinner();
  pay(sam, { transaction_id: 'zelle', amount: 50 });
  const groceries = { category_id: cat('Groceries') };
  const changed = services.transactionService.changeTransactionCategory('dinner', groceries, '2026-12-20');
  assert.deepEqual(
    changed.splits.map((p) => [p.category, p.amount, p.paid_back]),
    [
      ['Groceries', 30, 0],
      ['Groceries', 90, 50],
    ],
  );
  assert.equal(spent('2026-11', 'Groceries'), 30);
  assert.equal(partsOf('dinner').length, 2);

  add('target', '2026-11-22', 40, 'Shopping');
  services.splitService.saveSplits('target', [
    { category_id: cat('Shopping'), amount: 20 },
    { category_id: cat('Health'), amount: 20 },
  ]);
  services.transactionService.changeTransactionCategory('target', groceries, '2026-12-20');
  assert.deepEqual(partsOf('target'), []);
});

test('deleting the category moves the owed part to Uncategorized', () => {
  const { services, dining, stores, sam } = dinner();
  services.categoryService.deleteCategory(dining);
  assert.equal(stores.reports.owed.getOwedPart(sam)?.remaining, 90);
  assert.equal(stores.reports.transactions.getSplitPartsInOrder('dinner')[1].category, 'Uncategorized');
});

test('a changed amount: they owe what you typed, and your share takes the difference', () => {
  const cases: { name: string; amount: number; owed: [string, number, number][]; now: number; want: unknown[][] }[] = [
    { name: 'a tip', amount: 100, owed: [['Sam', 60, 0]], now: 118, want: [[null, 58], ['Sam', 60]] }, // prettier-ignore
    { name: 'a tip on one owed in full', amount: 100, owed: [['Sam', 100, 0]], now: 118, want: [['Sam', 100], [null, 18]] }, // prettier-ignore
    { name: 'less, within your share', amount: 100, owed: [['Sam', 60, 0]], now: 70, want: [[null, 10], ['Sam', 60]] }, // prettier-ignore
    { name: 'exactly what is owed', amount: 100, owed: [['Sam', 60, 0]], now: 60, want: [['Sam', 60]] },
    { name: 'less than is owed', amount: 100, owed: [['Sam', 40, 0], ['Lee', 40, 0]], now: 60, want: [['Sam', 30], ['Lee', 30]] }, // prettier-ignore
    { name: 'never below what was paid', amount: 100, owed: [['Sam', 40, 40], ['Lee', 40, 0]], now: 60, want: [['Sam', 40], ['Lee', 20]] }, // prettier-ignore
    { name: 'less than was paid', amount: 100, owed: [['Sam', 60, 50]], now: 30, want: [['Sam', 50]] },
    { name: 'nothing left', amount: 100, owed: [['Sam', 60, 0]], now: 0, want: [] },
  ];
  for (const c of cases) {
    const { db, add, services, pay, partsOf, stores, dining } = setUp();
    add('meal', '2026-11-20', c.amount, 'Dining Out');
    const yours = c.amount - c.owed.reduce((s, [, amount]) => s + amount, 0);
    const parts = services.splitService.saveSplits('meal', [
      ...(yours ? [{ category_id: dining, amount: yours }] : []),
      ...c.owed.map(([owed_by, amount]) => ({ category_id: dining, amount, owed_by })),
    ]);
    c.owed.forEach(([who, , paid]) => {
      if (paid) pay(parts.find((p) => p.owed_by === who)!.id, { cash: true, amount: paid });
    });
    db.prepare("UPDATE transactions SET amount = ? WHERE transaction_id = 'meal'").run(c.now);
    services.splitService.rebalanceSplits();
    services.splitService.rebalanceSplits(); // and it stays there
    assert.deepEqual(
      partsOf('meal').map((p) => p.slice(0, 2)),
      c.want,
      c.name,
    );
    assert.equal(
      stores.reports.owed.getPaybacksOfTransactionOldestFirst('meal', OWNER_ID).length,
      c.owed.filter(([, , paid]) => paid).length,
      `${c.name}: no payment is lost`,
    );
  }
});

test('what is owed and paid survives a pending charge posting', () => {
  const { add, owe, pay, db, services, partsOf, dining } = setUp();
  add('dinner-pending', '2026-11-20', 100, 'Dining Out', 1);
  pay(owe('dinner-pending', 100, 60), { cash: true, amount: 25 });
  add('dinner-posted', '2026-11-21', 118, 'Dining Out');
  // Even when the posted one was split before the two were matched.
  services.splitService.saveSplits('dinner-posted', [
    { category_id: dining, amount: 100 },
    { category_id: dining, amount: 18 },
  ]);
  services.splitService.carryOverSplits([
    { transaction_id: 'dinner-posted', pending_transaction_id: 'dinner-pending' },
  ]);
  db.exec("DELETE FROM transactions WHERE transaction_id = 'dinner-pending'");
  assert.deepEqual(partsOf('dinner-posted'), [
    [null, 58, 0, 58],
    ['Sam', 60, 25, 0],
  ]);
});

test('the posted charge keeps a payment recorded on the pending one, even when both have an owed part', () => {
  const { add, owe, pay, services, partsOf } = setUp();
  add('pending', '2026-11-20', 100, 'Dining Out', 1);
  add('posted', '2026-11-21', 100, 'Dining Out');
  pay(owe('pending', 100, 60), { cash: true, amount: 25 });
  owe('posted', 100, 60);
  services.splitService.carryOverSplits([{ transaction_id: 'posted', pending_transaction_id: 'pending' }]);
  assert.deepEqual(partsOf('posted')[1], ['Sam', 60, 25, 0]);
});

test('money that pays you back every month is not a paycheck', () => {
  const { add, owe, pay, services } = setUp();
  const months = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
  for (const m of months) {
    add(`internet-${m}`, `${m}-03`, 80, 'Utilities');
    add(`sam-${m}`, `${m}-05`, -40, 'Income');
  }
  const income = () => services.recurringService.getRecurring('2026-12-10').income.length;
  assert.equal(income(), 1);
  for (const m of months) pay(owe(`internet-${m}`, 80, 40), { transaction_id: `sam-${m}` });
  assert.equal(income(), 0);
});

test('a paycheck that also pays you back is still a paycheck, for the rest of it', () => {
  const { add, owe, pay, services } = setUp();
  for (const m of ['2026-09', '2026-10', '2026-11', '2026-12']) add(`pay-${m}`, `${m}-05`, -3000, 'Income');
  add('pay-2027-01', '2027-01-05', -3090, 'Income'); // work repaid a dinner with it
  add('dinner', '2026-12-20', 120, 'Dining Out');
  pay(owe('dinner', 120, 90), { transaction_id: 'pay-2027-01' });
  const [paycheck] = services.recurringService.getRecurring('2027-01-15').income;
  assert.deepEqual([paycheck.last_date, paycheck.amount], ['2027-01-05', 3000]);
  assert.equal(services.recurringService.getRecurringLeftThisMonth('2027-01-15').income_expected, 0);
});

test('a few cents left of a payment do not pass for a paycheck from the same payer', () => {
  const { db, add, owe, pay, services } = setUp();
  for (const m of ['2026-10', '2026-11', '2026-12', '2027-01']) add(`acme-${m}`, `${m}-05`, -3000, 'Income');
  add('acme-trip', '2026-12-19', -500.37, 'Income');
  db.exec("UPDATE transactions SET name = 'ACME INC'");
  add('hotel', '2026-12-10', 500, 'Travel');
  pay(owe('hotel', 500, 500), { transaction_id: 'acme-trip' });
  assert.deepEqual(
    services.recurringService.getRecurring('2027-01-15').income.map((i) => i.amount),
    [3000],
  );
});

test('Activity and the CSV show the amount that counts', () => {
  const { services, dining, cat, pay, sam } = dinner();
  pay(sam, { transaction_id: 'zelle', amount: 50 });
  const inCategory = (category_id: number) =>
    services.transactionService
      .getTransactions({ category_id }, OWNER_ID)
      .map((t) => [t.transaction_id, t.category_amount]);
  assert.deepEqual(inCategory(dining), [['dinner', 30]]);
  assert.deepEqual(inCategory(cat('Income')), [
    ['zelle', -40],
    ['pay-dec', undefined],
    ['pay-nov', undefined],
  ]);
  const zelle = services.transactionService.getTransactions({}, OWNER_ID).find((t) => t.transaction_id === 'zelle')!;
  assert.deepEqual([zelle.amount, zelle.pays_back, zelle.counted], [-90, 50, -40]);

  const [header, ...lines] = services.exportService
    .getTransactionsCsv({ from: null, to: null }, OWNER_ID)
    .trim()
    .split('\r\n')
    .map((l) => l.split(','));
  const at = (name: string) => header.indexOf(name);
  assert.deepEqual(
    lines.map((l) => [
      l[at('Transaction ID')],
      l[at('Amount (money out is positive)')],
      l[at('Transaction total')],
      l[at('Owed by')],
    ]),
    [
      ['pay-nov', '-3000', '-3000', ''],
      ['dinner', '30', '120', ''],
      ['dinner', '0', '120', 'Sam'],
      ['pay-dec', '-3000', '-3000', ''],
      ['zelle', '-40', '-90', ''],
    ],
  );
});

// ---- Month end ---------------------------------------------------------------------

// What can happen after a $120 dinner on Nov 20 with $90 of it Sam's. `bank` is what came into an account.
const AFTER: { name: string; bank: Record<string, number>; run: (s: ReturnType<typeof setUp>, sam: number) => void }[] =
  [
    { name: 'nothing', bank: {}, run: () => {} },
    { name: 'paid the same month', bank: { '2026-11': 90 }, run: (s, sam) => link(s, sam, '2026-11-25', 90) },
    { name: 'paid the next month', bank: { '2026-12': 90 }, run: (s, sam) => link(s, sam, '2026-12-05', 90) },
    { name: 'paid ahead', bank: { '2026-10': 90 }, run: (s, sam) => link(s, sam, '2026-10-25', 90) },
    { name: 'paid in cash', bank: {}, run: (s, sam) => s.pay(sam, { cash: true }) },
    { name: 'given up', bank: {}, run: (s, sam) => s.services.paybackService.setOwedClosed(sam, true, '2027-01-10') },
    {
      name: 'half paid, then given up',
      bank: { '2026-12': 45 },
      run: (s, sam) => {
        link(s, sam, '2026-12-05', 45);
        s.services.paybackService.setOwedClosed(sam, true, '2027-01-10');
      },
    },
  ];
function link(s: ReturnType<typeof setUp>, sam: number, date: string, amount: number): void {
  s.add('zelle', date, -amount, 'Income');
  s.pay(sam, { transaction_id: 'zelle' });
}

for (const paidFrom of ['the budget', 'a rollover budget', 'a sinking fund'] as const) {
  test(`month end never gives out the same dollar twice, or one that isn't there: from ${paidFrom}`, () => {
    for (const after of AFTER) {
      const s = setUp();
      const months = ['2026-10', '2026-11', '2026-12'];
      for (const m of months) s.add(`pay-${m}`, `${m}-01`, -1000, 'Income');
      s.db.prepare('UPDATE categories SET monthly_budget = 200 WHERE id = ?').run(s.dining);
      if (paidFrom === 'a rollover budget')
        s.db.prepare("UPDATE categories SET rollover_since = '2026-10' WHERE id = ?").run(s.dining);
      s.db.exec("INSERT INTO funds (id, name, starting_balance) VALUES (1, 'Trips', 500)");
      const fund = paidFrom === 'a sinking fund' ? 1 : null;
      s.add('dinner', '2026-11-20', 120, 'Dining Out');
      s.db.prepare("UPDATE transactions SET fund_id = ? WHERE transaction_id = 'dinner'").run(fund);
      const november = s.plan('2026-11').leftover;
      const sam = s.owe('dinner', 120, 90, s.dining, fund);
      after.run(s, sam);

      const leftovers = months.map((m) => s.plan(m).leftover);
      const why = `${after.name}: ${leftovers.join(', ')}`;
      // Money that came in the same month, or before, may add to November; nothing takes from it later.
      const early = (after.bank['2026-10'] ?? 0) + (after.bank['2026-11'] ?? 0);
      const inBalance = paidFrom !== 'the budget'; // the budget or fund already has it back
      assert.equal(leftovers[1], november + (inBalance ? 0 : early), `November, ${why}`);

      // Everything month end gave out, what rollover keeps and what the fund holds, against the cash there is.
      const carried = s.services.budgetService.getMonthSummary('2027-01').categories.find((c) => c.id === s.dining)!;
      const held =
        leftovers.reduce((a, b) => a + b, 0) +
        (carried.carried ?? 0) +
        s.services.fundService.getFundPlan('2027-01-15').funds[0].balance;
      const cash = 3000 + 500 - 120 + Object.values(after.bank).reduce((a, b) => a + b, 0);
      const expected = s.stores.reports.owed.getOpenOwedPartsOldestFirst().reduce((a, p) => a + p.remaining, 0);
      const inHand = after.name === 'paid in cash' ? 90 : 0;
      // A rollover budget or fund holds Sam's share from the start, so it may count on what is still to come.
      assert.ok(held <= cash + (inBalance ? expected + inHand : 0) + 0.001, `gave out ${held} of ${cash}, ${why}`);
      if (!inBalance) assert.equal(held, cash, why);
    }
  });
}

test('a payment that gets smaller pays back less, the newest link first', () => {
  const s = dinner();
  s.add('lunch', '2026-11-22', 40, 'Dining Out');
  const lunch = s.owe('lunch', 40, 40);
  s.pay(s.sam, { transaction_id: 'zelle', amount: 50 });
  s.pay(lunch, { transaction_id: 'zelle', amount: 40 });
  const shrinkTo = (amount: number) => {
    s.db.prepare("UPDATE transactions SET amount = ? WHERE transaction_id = 'zelle'").run(-amount);
    s.services.paybackService.fitPaybacksToPayments();
    const part = (id: number) => s.stores.reports.owed.getOwedPart(id)!.paid_back;
    return [part(s.sam), part(lunch), s.plan('2026-12').leftover];
  };
  assert.deepEqual(shrinkTo(90), [50, 40, 3090]);
  assert.deepEqual(shrinkTo(60), [50, 10, 3060]);
  assert.deepEqual(shrinkTo(10), [10, 0, 3010]);
  assert.deepEqual(shrinkTo(-5), [0, 0, 3000 - 5]);
});

test('month end: hidden charges count on neither side', () => {
  const { db, plan, sam, pay } = dinner();
  pay(sam, { transaction_id: 'zelle' });
  assert.deepEqual([plan('2026-11').leftover, plan('2026-12').leftover], [2880, 3090]);
  db.exec("UPDATE transactions SET hidden = 1 WHERE transaction_id = 'dinner'");
  assert.deepEqual([plan('2026-11').leftover, plan('2026-12').leftover], [3000, 3000]);
});

test('month end and the monthly report say when money is still owed to you', () => {
  const s = setUp();
  s.add('pay', '2026-11-01', -100, 'Income');
  s.add('dinner', '2026-11-20', 120, 'Dining Out');
  assert.match(s.plan('2026-11').shortfall!.message, /You spent more than you earned/);
  const sam = s.owe('dinner', 120, 90);
  const { shortfall, owed, leftover } = s.plan('2026-11');
  assert.deepEqual(owed, { held_back: 90, paid_back: 0, still_owed: 90 });
  assert.equal(leftover, -20);
  assert.deepEqual(shortfall, {
    amount: 0,
    message: '$90.00 is still owed to you, so there is nothing to divide up yet.',
  });
  const report = s.services.monthlyReportService.getMonthlyReport('2026-11', '2026-12-02');
  assert.match(report.headline, /\$90\.00 of what you paid is still owed to you\./);
  assert.deepEqual(report.leftover.owed, owed);

  s.pay(sam, { cash: true });
  assert.equal(
    s.plan('2026-11').shortfall!.message,
    'You paid $90.00 for other people this month, so nothing was left over.',
  );
});

test('what rollover keeps and what you paid for others add up to what is left out of the leftover', () => {
  const s = setUp();
  s.add('pay', '2026-11-01', -3000, 'Income');
  s.add('dinner', '2026-11-20', 120, 'Dining Out');
  s.db.prepare("UPDATE categories SET rollover_since = '2026-11', monthly_budget = 200 WHERE id = ?").run(s.dining);
  const parts = () => {
    const { summary, owed, kept_in_rollover: kept, leftover } = s.plan('2026-11');
    return [summary.income, summary.spent, owed.held_back, kept, leftover];
  };
  assert.deepEqual(parts(), [3000, 120, 0, 80, 2800]);
  s.owe('dinner', 120, 90);
  // Rollover's balance has $170 now, but $90 of that is Sam's to bring back.
  assert.deepEqual(parts(), [3000, 30, 90, 80, 2800]);
  // Rollover keeps all that is left: what is still owed is said too.
  s.db.exec("UPDATE transactions SET amount = -200 WHERE transaction_id = 'pay'");
  assert.match(
    s.plan('2026-11').shortfall!.message,
    /^Rollover categories are keeping .* \$90\.00 is still owed to you\.$/,
  );
});

test('an auto-rule leaves a charge someone owes you for where it is; searching for them finds it', () => {
  const { services, stores, db, cat, add, owe } = setUp();
  add('mine', '2026-11-18', 40, 'Dining Out');
  add('dinner', '2026-11-20', 120, 'Dining Out');
  db.exec("UPDATE transactions SET name = 'Bistro', merchant_name = 'Bistro', category_source = 'plaid'");
  owe('dinner', 120, 90);
  const { name } = stores.transactions.getTransactionById('mine')!;
  const change = services.transactionService.changeTransactionCategory(
    'mine',
    { category_id: cat('Groceries'), remember: true, apply_past: true },
    '2026-12-01',
  );
  assert.ok(change.rule, `a rule for ${name}`);
  assert.equal(change.rule.recategorized, 0);
  const dinnerNow = () => {
    const t = stores.transactions.getTransactionById('dinner')!;
    return [t.category_id, t.category_source];
  };
  assert.equal(dinnerNow()[0], cat('Dining Out'));
  // Undo of a category you picked still hands it back to be sorted.
  const change2 = (category_id: number | null) =>
    services.transactionService.changeTransactionCategory('dinner', { category_id }, '2026-12-01');
  change2(cat('Travel'));
  change2(null);
  assert.deepEqual(dinnerNow(), [cat('Groceries'), 'rule']);
  // Nor does "also change ones I picked by hand".
  change2(cat('Travel'));
  const byHand = services.ruleService.addRule(
    { field: 'merchant', pattern: 'Bistro', category_id: cat('Shopping'), include_by_hand: true },
    '2026-12-01',
  );
  assert.equal(byHand.released, 1); // only the one nobody owes you for
  assert.deepEqual(dinnerNow(), [cat('Travel'), 'user']);
  assert.deepEqual(
    services.transactionService.getTransactions({ q: 'sam' }, OWNER_ID).map((t) => t.transaction_id),
    ['dinner'],
  );
});
