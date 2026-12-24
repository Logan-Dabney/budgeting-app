// The list to check: the categories the app picked by itself, until you say they're right. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { MAX_BULK_TRANSACTIONS } from '../../src/config/constants.ts';
import { buildTestWiring, OWNER_ID } from '../wiring.ts';

const MONTH = '2026-12';

function setUp() {
  const db = openDatabase(':memory:');
  db.exec(`INSERT INTO items (item_id, access_token_enc) VALUES ('i', 'x');
    INSERT INTO accounts (account_id, item_id, name, type) VALUES ('a', 'i', 'Checking', 'depository');`);
  const { stores, services } = buildTestWiring(db);
  const category = (name: string) =>
    (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number }).id;
  const add = (id: string, date = '2026-12-05', extra: { pending?: number; primary?: string | null } = {}) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, amount, plaid_category_primary, pending)
         VALUES (?, 'a', ?, ?, 20, ?, ?)`,
      )
      .run(id, date, id, extra.primary === undefined ? 'GENERAL_MERCHANDISE' : extra.primary, extra.pending ?? 0);
  const { transactionService } = services;
  const listed = () => transactionService.getTransactions({ to_check: 'true' }, OWNER_ID).map((t) => t.transaction_id);
  const counts = () => transactionService.getMonthsToCheck(MONTH, OWNER_ID).map((m) => m.count);
  const check = (id: string, categoryId: number | null) =>
    transactionService.setCheckedCategories({ transactions: [{ transaction_id: id, category_id: categoryId }] });
  return { db, stores, services, category, add, listed, counts, check };
}

test('only what the app sorted by itself is to check', () => {
  const { stores, services, category, add, listed, counts } = setUp();
  for (const id of ['app', 'hand', 'hidden', 'split', 'owed', 'ruled']) add(id);
  add('unknown', '2026-12-05', { primary: null });
  add('pending', '2026-12-05', { pending: 1 });
  services.ruleService.saveRule({
    pattern: 'ruled',
    category_id: category('Groceries'),
    fund_id: null,
    min_amount: null,
    max_amount: null,
    starts_on: null,
  });
  services.ruleService.categorizeAllTransactions();
  stores.transactions.setTransactionCategory('hand', category('Groceries'), 'user');
  stores.transactions.setTransactionHidden('hidden', true);
  const shopping = category('Shopping');
  services.splitService.saveSplits('split', [
    { category_id: shopping, amount: 5 },
    { category_id: category('Groceries'), amount: 15 },
  ]);
  services.splitService.saveSplits('owed', [{ category_id: shopping, amount: 20, owed_by: 'Sam' }]);
  // One the app has no idea about too.
  assert.deepEqual(listed(), ['app', 'unknown']);
  assert.deepEqual(counts(), [0, 2]);
  assert.deepEqual(
    services.transactionService.getTransactions({ to_check: 'true', show_hidden: 'true' }, OWNER_ID).length,
    2,
  );
});

test('last month and this one are counted, older ones never', () => {
  const { services, add, counts } = setUp();
  add('october', '2026-10-31');
  add('first', '2026-11-01');
  add('last', '2026-11-30');
  add('now', '2026-12-31');
  services.ruleService.categorizeAllTransactions();
  assert.deepEqual(counts(), [2, 1]);
  assert.deepEqual(
    services.transactionService.getMonthsToCheck('2027-01', OWNER_ID).map((m) => m.month),
    ['2026-12', '2027-01'],
  );
});

test('saying it is right takes it off, changes nothing else, and Undo brings it back', () => {
  const { stores, services, category, add, listed, check } = setUp();
  add('amazon');
  services.ruleService.categorizeAllTransactions();
  const before = stores.transactions.getTransactionById('amazon')!;
  assert.deepEqual(check('amazon', category('Shopping')), { saved: 1 });
  assert.deepEqual(listed(), []);
  assert.deepEqual(
    { ...stores.transactions.getTransactionById('amazon') },
    { ...before, checked_category_id: category('Shopping') },
  );
  assert.equal(stores.rules.getRulesNewestFirst().length, 0);
  check('amazon', null);
  assert.deepEqual(listed(), ['amazon']);
});

test('one the app moves later is to check again, and one it moved since you looked stays', () => {
  const { db, services, category, add, listed, check } = setUp();
  add('amazon');
  services.ruleService.categorizeAllTransactions();
  check('amazon', category('Shopping'));
  // The bank changes its mind.
  db.exec("UPDATE transactions SET plaid_category_primary = 'TRAVEL'");
  services.ruleService.categorizeAllTransactions();
  assert.deepEqual(listed(), ['amazon']);
  // An old screen still says Shopping.
  check('amazon', category('Shopping'));
  assert.deepEqual(listed(), ['amazon']);
  check('amazon', category('Travel'));
  assert.deepEqual(listed(), []);
});

test('a sync keeps what you checked, and a pending charge is to check once it posts', () => {
  const { stores, services, category, add, listed, check } = setUp();
  add('amazon');
  add('coffee', '2026-12-06', { pending: 1 });
  services.ruleService.categorizeAllTransactions();
  check('amazon', category('Shopping'));
  assert.deepEqual(listed(), []);
  for (const id of ['amazon', 'coffee'])
    stores.transactions.upsertSyncedTransaction({
      transaction_id: id,
      account_id: 'a',
      date: '2026-12-07',
      authorized_date: null,
      name: id,
      merchant_name: null,
      amount: 20,
      iso_currency_code: 'USD',
      pending: 0,
      plaid_category_primary: 'GENERAL_MERCHANDISE',
      plaid_category_detailed: null,
      plaid_category_confidence: null,
    });
  services.ruleService.categorizeAllTransactions();
  assert.deepEqual(listed(), ['coffee']);
});

test('a category you deleted is no longer the checked one', () => {
  const { db, stores, services, category, add, check } = setUp();
  add('amazon');
  services.ruleService.categorizeAllTransactions();
  check('amazon', category('Shopping'));
  db.prepare('DELETE FROM categories WHERE id = ?').run(category('Shopping'));
  assert.equal(stores.transactions.getTransactionById('amazon')?.checked_category_id, null);
});

test('what it cannot take is refused, all of it', () => {
  const { services, category, add, listed } = setUp();
  add('amazon');
  services.ruleService.categorizeAllTransactions();
  const save = (body: Record<string, unknown> | undefined) => () =>
    services.transactionService.setCheckedCategories(body);
  const good = { transaction_id: 'amazon', category_id: category('Shopping') };
  assert.throws(save(undefined), { status: 400 });
  assert.throws(save({ transactions: [] }), { status: 400 });
  assert.throws(save({ transactions: ['amazon'] }), { status: 400 });
  assert.throws(save({ transactions: [good, { transaction_id: 'amazon' }] }), { status: 400 });
  assert.throws(save({ transactions: [good, { ...good, category_id: 9999 }] }), { status: 400 });
  assert.throws(save({ transactions: Array(MAX_BULK_TRANSACTIONS + 1).fill(good) }), { status: 400 });
  assert.deepEqual(listed(), ['amazon']);
  // One a sync replaced since is left out.
  assert.deepEqual(save({ transactions: [good, { ...good, transaction_id: 'gone' }] })(), { saved: 1 });
});

test('with Uncategorized renamed, one the app has no idea about is still to check', () => {
  const { db, services, add, listed, counts } = setUp();
  db.exec("UPDATE categories SET name = 'Misc' WHERE name = 'Uncategorized'");
  add('unknown', '2026-12-05', { primary: null });
  services.ruleService.categorizeAllTransactions();
  assert.deepEqual([listed(), counts()], [['unknown'], [0, 1]]);
});
