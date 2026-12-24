// Your own details on a transaction (issue #133): a note, a name you choose, and hidden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../src/db/index.ts';
import { randomBytes } from 'node:crypto';
import { buildTestWiring, OWNER_ID } from '../wiring.ts';
import { encrypt } from '../../src/utils/crypto.ts';
import { plaidClient } from '../../src/clients/plaid/plaid-client.ts';
import type { LinkRow } from '../../src/db/types/link.ts';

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
  const { stores, services } = setUp();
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
  // null and blank both clear, and with neither set there is no note row.
  assert.deepEqual(svc.changeTransactionDetails('t1', { display_name: null, note: '   ', hidden: false }), {
    transaction_id: 't1',
    display_name: null,
    note: null,
    hidden: 0,
  });
  assert.equal(stores.transactions.getTransactionNote('t1'), undefined);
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
  assert.equal(services.transactionService.getTransactions({}, OWNER_ID)[0].note, null);
});

test('Activity leaves hidden ones out unless asked, and searches your name and note', () => {
  const { db, stores, services } = setUp();
  hide(db, 'dup');
  services.transactionService.changeTransactionDetails('t1', { display_name: 'Amazon', note: 'phone case' });
  const ids = (q: Parameters<typeof services.transactionService.getTransactions>[0]) =>
    services.transactionService
      .getTransactions(q, OWNER_ID)
      .map((t) => t.transaction_id)
      .sort();

  assert.deepEqual(ids({}), ['t1', 't2']);
  assert.deepEqual(ids({ show_hidden: 'true' }), ['dup', 't1', 't2']);
  assert.deepEqual(
    stores.reports.activity
      .getActivityNewestFirst({ viewerId: OWNER_ID, q: 'amazon' }, 10)
      .map((t) => t.transaction_id),
    ['t1'],
  );
  assert.deepEqual(
    stores.reports.activity
      .getActivityNewestFirst({ viewerId: OWNER_ID, q: 'phone case' }, 10)
      .map((t) => t.transaction_id),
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

  // The reads that use whole transactions. (Mortgage payments keep hidden ones: a manual
  // mortgage's balance, like the bank's balances and net worth, ignores hide.)
  const notDup = (rows: { transaction_id: string }[]) => !rows.some((r) => r.transaction_id === 'dup');
  assert.ok(notDup(stores.reports.recurring.getTransactionsSince('2026-01-01')), 'bills and paychecks');
  assert.ok(notDup(stores.reports.alerts.getLargeChargesSince(1, '2026-01-01')), 'large charge alerts');
  assert.ok(notDup(stores.transactions.getSharedTransactionsBetween('2026-11-01', '2026-11-30')), 'bill calendar');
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
  const t1 = { ...stores.transactions.getTransactionById('t1'), ...stores.transactions.getTransactionNote('t1') };
  assert.deepEqual([t1.display_name, t1.note, t1.hidden, t1.amount], ['Amazon', 'gift', 1, 42]);

  // The pending charge posts under a new id.
  stores.transactions.upsertSyncedTransaction({ ...synced, transaction_id: 'posted' });
  stores.transactions.copyDetailsToPosted('t1', 'posted');
  const posted = stores.transactions.getTransactionNote('posted');
  assert.deepEqual(
    [posted?.display_name, posted?.note, stores.transactions.getTransactionById('posted')?.hidden],
    ['Amazon', 'gift', 1],
  );

  // A detail already set on the posted one wins.
  services.transactionService.changeTransactionDetails('posted', { note: 'mine', hidden: false });
  stores.transactions.copyDetailsToPosted('t1', 'posted');
  const again = stores.transactions.getTransactionNote('posted');
  assert.deepEqual([again?.note, again?.display_name], ['mine', 'Amazon']);
});

test('a bank sync carries your details from a pending charge to its posted one', async () => {
  const { db, services } = setUp();
  const encryptionKey = randomBytes(32);
  db.prepare("UPDATE items SET access_token_enc = ? WHERE item_id = 'i'").run(encrypt('access', encryptionKey));
  db.prepare("UPDATE transactions SET pending = 1 WHERE transaction_id = 't1'").run();
  services.transactionService.changeTransactionDetails('t1', { display_name: 'Amazon', note: 'gift', hidden: true });
  const base = { account_id: 'a', date: '2026-11-06', name: AMAZON, merchant_name: null, iso_currency_code: 'USD' };
  let page = 0;
  const pages = [
    // Plaid updates the pending charge, then it posts under a new id.
    { added: [], modified: [{ ...base, transaction_id: 't1', amount: 40, pending: true }], removed: [] },
    {
      added: [{ ...base, transaction_id: 'posted', pending_transaction_id: 't1', amount: 42, pending: false }],
      modified: [],
      removed: [{ transaction_id: 't1' }],
    },
  ];
  const plaid = {
    transactionsSync: async () => ({
      data: { ...pages[page++], has_more: false, next_cursor: `c${page}`, accounts: [] },
    }),
    accountsGet: async () => ({
      data: { accounts: [{ account_id: 'a', name: 'Checking', type: 'depository', balances: { current: 1 } }] },
    }),
    liabilitiesGet: async () => {
      throw Object.assign(new Error('no'), { response: { data: { error_code: 'PRODUCTS_NOT_SUPPORTED' } } });
    },
  };
  const { syncService } = buildTestWiring(db, {
    plaid: plaidClient(plaid as never),
    config: { encryptionKey },
  } as never).services;
  const item = () => db.prepare("SELECT * FROM items WHERE item_id = 'i'").get() as LinkRow;
  const details = (id: string) =>
    db
      .prepare(
        `SELECT n.note, n.display_name, t.hidden
         FROM transactions t LEFT JOIN transaction_notes n USING (transaction_id) WHERE t.transaction_id = ?`,
      )
      .get(id);

  await syncService.syncConnection(item(), 'auto');
  assert.deepEqual({ ...details('t1') }, { note: 'gift', display_name: 'Amazon', hidden: 1 });
  await syncService.syncConnection(item(), 'auto');
  assert.equal(details('t1'), undefined);
  // The pending one's note row went with it.
  assert.deepEqual(db.prepare("SELECT transaction_id FROM transaction_notes WHERE transaction_id = 't1'").all(), []);
  assert.deepEqual({ ...details('posted') }, { note: 'gift', display_name: 'Amazon', hidden: 1 });
  assert.deepEqual(
    db.prepare('SELECT transaction_id FROM transaction_lines WHERE transaction_id = ?').all('posted'),
    [],
  );
});

test('the category and tax tag you picked follow a pending charge to its posted one', async () => {
  const { db, groceries } = setUp();
  const encryptionKey = randomBytes(32);
  db.prepare("UPDATE items SET access_token_enc = ? WHERE item_id = 'i'").run(encrypt('access', encryptionKey));
  // t1 is your own pick; t2 was sorted by the app, so its posted one is sorted afresh.
  db.exec(`UPDATE transactions SET pending = 1 WHERE transaction_id IN ('t1', 't2');
    UPDATE transactions SET category_source = 'plaid' WHERE transaction_id = 't2';
    INSERT INTO tax_tags (transaction_id, tag) VALUES ('t1', 'charity');`);
  const posted = (id: string, pendingId: string, name: string) => ({
    transaction_id: id,
    pending_transaction_id: pendingId,
    account_id: 'a',
    date: '2026-11-06',
    name,
    merchant_name: null,
    amount: 40,
    iso_currency_code: 'USD',
    pending: false,
    personal_finance_category: { primary: 'ENTERTAINMENT', detailed: 'ENTERTAINMENT_OTHER' },
  });
  const plaid = {
    transactionsSync: async () => ({
      data: {
        added: [posted('p1', 't1', AMAZON), posted('p2', 't2', 'Kroger')],
        modified: [],
        removed: [{ transaction_id: 't1' }, { transaction_id: 't2' }],
        has_more: false,
        next_cursor: 'c1',
        accounts: [],
      },
    }),
    accountsGet: async () => ({
      data: { accounts: [{ account_id: 'a', name: 'Checking', type: 'depository', balances: { current: 1 } }] },
    }),
    liabilitiesGet: async () => {
      throw Object.assign(new Error('no'), { response: { data: { error_code: 'PRODUCTS_NOT_SUPPORTED' } } });
    },
  };
  const { stores, services } = buildTestWiring(db, {
    plaid: plaidClient(plaid as never),
    config: { encryptionKey },
  } as never);
  await services.syncService.syncConnection(
    db.prepare("SELECT * FROM items WHERE item_id = 'i'").get() as LinkRow,
    'auto',
  );

  const entertainment = (db.prepare("SELECT id FROM categories WHERE name = 'Entertainment'").get() as { id: number })
    .id;
  const category = (id: string) => {
    const t = stores.transactions.getTransactionById(id);
    return [t?.category_id, t?.category_source];
  };
  assert.deepEqual(category('p1'), [groceries, 'user']);
  assert.deepEqual(category('p2'), [entertainment, 'plaid']);
  assert.deepEqual(
    db
      .prepare('SELECT transaction_id, tag FROM tax_tags')
      .all()
      .map((r) => ({ ...r })),
    [{ transaction_id: 'p1', tag: 'charity' }],
  );

  // What you set on the posted one itself wins.
  stores.transactions.upsertSyncedTransaction({
    ...stores.transactions.getTransactionById('p1')!,
    transaction_id: 'old',
    pending: 0,
  });
  stores.transactions.setTransactionCategory('old', entertainment, 'user');
  stores.transactions.setTransactionTaxTag('old', 'medical');
  stores.transactions.copyDetailsToPosted('old', 'p1');
  assert.deepEqual(category('p1'), [groceries, 'user']);
  assert.equal(
    (db.prepare("SELECT tag FROM tax_tags WHERE transaction_id = 'p1'").get() as { tag: string }).tag,
    'charity',
  );
});
