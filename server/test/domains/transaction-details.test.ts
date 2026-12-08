// Your own details on a transaction (issue #133): a note, a name you choose, and hidden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring } from '../wiring.ts';

const AMAZON = 'AMZN MKTP US*2K4';

function setUp() {
  const db = openDatabase(':memory:');
  db.exec(`INSERT INTO items (item_id, access_token_enc) VALUES ('i', 'x');
    INSERT INTO accounts (account_id, item_id, name, type) VALUES ('a', 'i', 'Checking', 'depository');`);
  const groceries = (db.prepare("SELECT id FROM categories WHERE name = 'Groceries'").get() as { id: number }).id;
  const add = (id: string, name: string, amount: number, date = '2026-11-05') =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, amount, category_id, category_source)
         VALUES (?, 'a', ?, ?, ?, ?, 'user')`,
      )
      .run(id, date, name, amount, groceries);
  add('t1', AMAZON, 40);
  add('t2', 'Kroger', 60);
  add('dup', 'Kroger', 60);
  return { db, groceries, ...buildTestWiring(db) };
}

const hide = (db: DatabaseSync, id: string) =>
  db.prepare('UPDATE transactions SET hidden = 1 WHERE transaction_id = ?').run(id);

test('note, name and hidden are saved, cleared and kept when left out', () => {
  const { services } = setUp();
  const svc = services.transactionService;

  assert.deepEqual(svc.changeTransactionDetails('t1', { display_name: '  Amazon ', note: 'Birthday gift' }), {
    transaction_id: 't1',
    display_name: 'Amazon',
    note: 'Birthday gift',
    hidden: 0,
  });
  // Only hidden sent: the name and note stay.
  assert.deepEqual(svc.changeTransactionDetails('t1', { hidden: true }), {
    transaction_id: 't1',
    display_name: 'Amazon',
    note: 'Birthday gift',
    hidden: 1,
  });
  // null and blank both clear.
  assert.deepEqual(svc.changeTransactionDetails('t1', { display_name: null, note: '   ', hidden: false }), {
    transaction_id: 't1',
    display_name: null,
    note: null,
    hidden: 0,
  });
});

test('bad details are refused with a reason, and an unknown transaction is a 404', () => {
  const { services } = setUp();
  const svc = services.transactionService;
  assert.throws(() => svc.changeTransactionDetails('nope', { note: 'x' }), { status: 404 });
  assert.throws(() => svc.changeTransactionDetails('t1', { hidden: 'yes' }), { status: 400, message: /hidden/ });
  assert.throws(() => svc.changeTransactionDetails('t1', { note: 5 }), { status: 400, message: /note/ });
  assert.throws(() => svc.changeTransactionDetails('t1', { note: 'x'.repeat(501) }), { status: 400 });
  assert.throws(() => svc.changeTransactionDetails('t1', { display_name: 'x'.repeat(81) }), { status: 400 });
  // Nothing was written.
  assert.equal(services.transactionService.getTransactions({})[0].note, null);
});

test('Activity leaves hidden ones out unless asked, and searches your name and note', () => {
  const { db, stores, services } = setUp();
  hide(db, 'dup');
  services.transactionService.changeTransactionDetails('t1', { display_name: 'Amazon', note: 'phone case' });
  const ids = (q: Parameters<typeof services.transactionService.getTransactions>[0]) =>
    services.transactionService
      .getTransactions(q)
      .map((t) => t.transaction_id)
      .sort();

  assert.deepEqual(ids({}), ['t1', 't2']);
  assert.deepEqual(ids({ show_hidden: 'true' }), ['dup', 't1', 't2']);
  assert.deepEqual(
    stores.reports.activity.getActivityNewestFirst({ q: 'amazon' }, 10).map((t) => t.transaction_id),
    ['t1'],
  );
  assert.deepEqual(
    stores.reports.activity.getActivityNewestFirst({ q: 'phone case' }, 10).map((t) => t.transaction_id),
    ['t1'],
  );
});

test('a hidden transaction counts nowhere that counts money', () => {
  const { db, groceries, stores, services } = setUp();
  const spent = () =>
    stores.reports.budget
      .getMonthCategoriesInDisplayOrder('2026-11-01', '2026-11-30', '2026-11')
      .find((c) => c.id === groceries)?.net;
  assert.equal(spent(), 160);
  hide(db, 'dup');
  // The transaction_lines view is what budgets, trends, reports, forecasts, taxes and Ask read.
  assert.equal(spent(), 100);
  assert.equal(
    services.budgetService.getMonthSummary('2026-11').categories.find((c) => c.id === groceries)?.spent,
    100,
  );
  const lines = db.prepare("SELECT transaction_id FROM transaction_lines WHERE transaction_id = 'dup'").all();
  assert.deepEqual(lines, []);
  // A split hidden transaction is left out too.
  db.prepare("INSERT INTO transaction_splits (transaction_id, category_id, amount) VALUES ('dup', ?, 60)").run(
    groceries,
  );
  assert.equal(spent(), 100);

  // The reads that use whole transactions.
  const notDup = (rows: { transaction_id: string }[]) => !rows.some((r) => r.transaction_id === 'dup');
  assert.ok(notDup(stores.reports.recurring.getTransactionsSince('2026-01-01')), 'bills and paychecks');
  assert.ok(notDup(stores.reports.alerts.getLargeChargesSince(1, '2026-01-01')), 'large charge alerts');
  assert.ok(notDup(stores.reports.mortgage.getPaymentCandidatesAfterOldestFirst('2026-01-01')), 'mortgage payments');
  assert.ok(notDup(stores.transactions.getTransactionsBetween('2026-11-01', '2026-11-30')), 'bill calendar');
  assert.equal(
    stores.reports.ask.getMatchingLinesNewestFirst(
      { from: null, to: null, text: 'kroger', category: null, minAmount: null, maxAmount: null },
      10,
    ).n,
    1,
  );
});

test('a sync never overwrites your details, and they follow a pending charge to its posted one', () => {
  const { stores, services } = setUp();
  services.transactionService.changeTransactionDetails('t1', { display_name: 'Amazon', note: 'gift', hidden: true });
  const synced = {
    transaction_id: 't1',
    account_id: 'a',
    date: '2026-11-06',
    authorized_date: null,
    name: AMAZON,
    merchant_name: null,
    amount: 42,
    iso_currency_code: 'USD',
    pending: 0 as const,
    plaid_category_primary: null,
    plaid_category_detailed: null,
    plaid_category_confidence: null,
  };
  stores.transactions.upsertSyncedTransaction(synced);
  const t1 = stores.transactions.getTransactionById('t1');
  assert.deepEqual([t1?.display_name, t1?.note, t1?.hidden, t1?.amount], ['Amazon', 'gift', 1, 42]);

  // The pending charge posts under a new id.
  stores.transactions.upsertSyncedTransaction({ ...synced, transaction_id: 'posted' });
  stores.transactions.copyDetailsToPosted('t1', 'posted');
  const posted = stores.transactions.getTransactionById('posted');
  assert.deepEqual([posted?.display_name, posted?.note, posted?.hidden], ['Amazon', 'gift', 1]);

  // A detail already set on the posted one wins.
  services.transactionService.changeTransactionDetails('posted', { note: 'mine', hidden: false });
  stores.transactions.copyDetailsToPosted('t1', 'posted');
  const again = stores.transactions.getTransactionById('posted');
  assert.deepEqual([again?.note, again?.display_name], ['mine', 'Amazon']);
});
