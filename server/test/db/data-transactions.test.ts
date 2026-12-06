import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, createData } from '../../src/db/index.ts';
import type { SyncedTransaction } from '../../src/db/data/transactions.ts';

function setup() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('item1', 'x', 'Bank')").run();
  db.prepare("INSERT INTO accounts (account_id, item_id, name) VALUES ('acc1', 'item1', 'Checking')").run();
  const row = (id: string) => db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(id);
  const categoryId = (name: string) => db.prepare('SELECT id FROM categories WHERE name = ?').get(name).id as number;
  return { db, data: createData(db).transactions, row, categoryId };
}

const plaid = (over: Partial<SyncedTransaction> = {}): SyncedTransaction => ({
  transaction_id: 't1',
  account_id: 'acc1',
  date: '2026-12-01',
  authorized_date: null,
  name: 'COSTCO #12',
  merchant_name: 'Costco',
  amount: 84.12,
  iso_currency_code: 'USD',
  pending: 1,
  plaid_category_primary: 'FOOD_AND_DRINK',
  plaid_category_detailed: 'FOOD_AND_DRINK_GROCERIES',
  plaid_category_confidence: 'HIGH',
  ...over,
});

test('a sync adds and updates Plaid columns, keeps your category, and removes', () => {
  const { data, row, categoryId } = setup();
  data.sync.upsert(plaid());
  assert.equal(data.read.exists('t1'), true);
  assert.equal(data.read.exists('nope'), false);
  assert.equal(row('t1').pending, 1);

  data.categorize.pick(categoryId('Shopping'), 't1');
  data.sync.upsert(plaid({ amount: 90.5, pending: 0, name: 'COSTCO WHOLESALE' }));
  const t = data.read.byId('t1');
  assert.equal(t.amount, 90.5);
  assert.equal(t.pending, 0);
  assert.equal(t.name, 'COSTCO WHOLESALE');
  assert.equal(t.category_id, categoryId('Shopping'));
  assert.equal(t.category_source, 'user');
  assert.equal(data.read.withCategory('t1').category, 'Shopping');
  assert.deepEqual({ ...data.read.amountOf('t1') }, { amount: 90.5 });

  data.sync.remove('t1');
  assert.equal(row('t1'), undefined);
  assert.equal(data.read.byId('t1'), undefined);
});

test('categorize sets, releases and counts without touching hand picks it is not asked to', () => {
  const { db, data, row, categoryId } = setup();
  data.sync.upsert(plaid());
  data.sync.upsert(plaid({ transaction_id: 't2', date: '2026-12-02' }));
  const groceries = categoryId('Groceries');

  assert.deepEqual(
    data.categorize.notPicked().map((t) => t.transaction_id),
    ['t1', 't2'],
  );
  data.categorize.set(groceries, 'plaid', 't1');
  assert.equal(row('t1').category_id, groceries);
  assert.equal(row('t1').category_source, 'plaid');

  data.categorize.pick(categoryId('Shopping'), 't2');
  assert.deepEqual(
    data.categorize.notPicked().map((t) => t.transaction_id),
    ['t1'],
  );
  assert.deepEqual(
    data.categorize.pickedByHand().map((t) => t.transaction_id),
    ['t2'],
  );
  // t1 matches "costco", sits elsewhere and wasn't picked by hand.
  assert.equal(data.categorize.countOthers('t2', categoryId('Shopping'), 'costco'), 1);
  assert.equal(data.categorize.countOthers('t2', groceries, 'costco'), 0);

  data.categorize.release('t2');
  assert.equal(row('t2').category_source, null);
  assert.equal(row('t2').category_id, categoryId('Shopping'));

  // A deleted category: its transactions go back to sorting, its split parts to Uncategorized.
  data.splits.insert('t1', groceries, 40, null, null, null, 0);
  data.splits.insert('t1', groceries, 44.12, null, null, null, 1);
  db.prepare('DELETE FROM categories WHERE id = ?').run(groceries);
  data.categorize.releaseUncategorized();
  data.categorize.splitsToUncategorized();
  assert.equal(row('t1').category_source, null);
  assert.deepEqual(
    db
      .prepare('SELECT category_id FROM transaction_splits ORDER BY id')
      .all()
      .map((s) => s.category_id),
    [categoryId('Uncategorized'), categoryId('Uncategorized')],
  );
});

test('fund assignment: rules, hand picks, carrying to a posted charge, and counts', () => {
  const { db, data, row } = setup();
  const fund = Number(db.prepare("INSERT INTO funds (name) VALUES ('Car')").run().lastInsertRowid);
  data.sync.upsert(plaid());
  data.sync.upsert(plaid({ transaction_id: 't2' }));

  data.funds.set(fund, 'rule', 't1');
  assert.deepEqual({ ...data.funds.fundOf('t1') }, { fund_id: fund, fund_source: 'rule' });
  assert.equal(data.funds.pickedByHand('t1'), undefined);
  assert.equal(data.funds.countIn(fund), 1);
  assert.equal(data.funds.countIn(null), 1);

  data.funds.pick(fund, 't1');
  assert.deepEqual({ ...data.funds.pickedByHand('t1') }, { fund_id: fund, fund_source: 'user' });
  assert.deepEqual(
    data.funds.notPicked().map((t) => t.transaction_id),
    ['t2'],
  );

  // Carrying never overwrites a hand pick.
  data.funds.carry(fund, 'user', 't2');
  assert.equal(row('t2').fund_id, fund);
  data.funds.carry(null, null, 't2');
  assert.equal(row('t2').fund_id, fund);

  data.funds.backToRules('t2');
  assert.equal(row('t2').fund_id, null);
  assert.equal(row('t2').fund_source, null);

  data.funds.releaseFrom([fund]);
  assert.equal(row('t1').fund_source, null);
  assert.equal(row('t1').fund_id, fund);
  assert.deepEqual({ ...data.read.find('t1') }, { transaction_id: 't1' });
});

test('a split round-trip: insert, read, tag, carry to the posted charge, rebalance, clear', () => {
  const { db, data, categoryId } = setup();
  data.sync.upsert(plaid({ amount: 100 }));
  data.sync.upsert(plaid({ transaction_id: 't2', amount: 110 }));
  const groceries = categoryId('Groceries');
  const shopping = categoryId('Shopping');

  data.splits.insert('t1', groceries, 60, 'food', null, null, 0);
  data.splits.insert('t1', shopping, 40, null, 'charity', null, 1);
  const parts = data.splits.forTransaction('t1');
  assert.deepEqual(
    parts.map((p) => [p.category, p.amount, p.note, p.tax_tag]),
    [
      ['Groceries', 60, 'food', null],
      ['Shopping', 40, null, 'charity'],
    ],
  );
  assert.equal(data.splits.setTaxTag('medical', parts[0].id, 't1'), 1);
  assert.equal(data.splits.setTaxTag('medical', parts[0].id, 't2'), 0);
  assert.equal(data.splits.forTransactions(['t1', 't2'])[0].tax_tag, 'medical');

  data.splits.carryToPosted('t2', 't1');
  assert.deepEqual(data.splits.forTransaction('t1'), []);
  assert.deepEqual(
    data.splits.forTransactions(['t1', 't2']).map((p) => p.transaction_id),
    ['t2', 't2'],
  );
  assert.deepEqual(
    data.splits.unbalanced().map((t) => ({ ...t })),
    [{ transaction_id: 't2', amount: 110 }],
  );
  const amounts = data.splits.amounts('t2');
  data.splits.setAmount(66, amounts[0].id);
  data.splits.setAmount(44, amounts[1].id);
  assert.deepEqual(data.splits.unbalanced(), []);

  data.splits.clear('t2');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transaction_splits').get().n, 0);
});

test('a receipt round-trip: insert, list, read, move, remove', () => {
  const { db, data } = setup();
  data.sync.upsert(plaid());
  data.sync.upsert(plaid({ transaction_id: 't2' }));
  const photo = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);

  const id = data.receipts.insert('t1', 'image/jpeg', photo.length, photo);
  assert.equal(data.receipts.count('t1'), 1);
  assert.equal(data.receipts.info(id).bytes, photo.length);
  assert.deepEqual(
    data.receipts.list('t1').map((r) => r.id),
    [id],
  );
  assert.deepEqual(Buffer.from(data.receipts.photo(id).data), photo);

  data.receipts.move('t2', 't1');
  assert.equal(data.receipts.count('t1'), 0);
  assert.equal(db.prepare('SELECT transaction_id FROM receipts WHERE id = ?').get(id).transaction_id, 't2');

  assert.equal(data.receipts.remove(id), true);
  assert.equal(data.receipts.remove(id), false);
  assert.equal(data.receipts.photo(id), undefined);
});

test('tax tags: set, change and clear', () => {
  const { db, data } = setup();
  data.sync.upsert(plaid());
  const tag = () => db.prepare("SELECT tag FROM tax_tags WHERE transaction_id = 't1'").get()?.tag;

  data.taxTags.set('t1', 'medical');
  assert.equal(tag(), 'medical');
  data.taxTags.set('t1', 'none');
  assert.equal(tag(), 'none');
  data.taxTags.clear('t1');
  assert.equal(tag(), undefined);
});

test('demo seeding adds made-up transactions and picks the latest two Target runs', () => {
  const { db, data, categoryId } = setup();
  for (const [id, date] of [
    ['demo-1', '2026-10-01'],
    ['demo-2', '2026-11-01'],
    ['demo-3', '2026-12-01'],
  ]) {
    data.demo.insert(id, 'acc1', date, 'TARGET', 'Target', 50, 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_OTHER');
  }
  assert.equal(
    db.prepare("SELECT iso_currency_code FROM transactions WHERE transaction_id = 'demo-1'").get().iso_currency_code,
    'USD',
  );
  data.demo.pickLatestTarget(categoryId('Groceries'));
  assert.deepEqual(
    db
      .prepare("SELECT transaction_id FROM transactions WHERE category_source = 'user' ORDER BY transaction_id")
      .all()
      .map((t) => t.transaction_id),
    ['demo-2', 'demo-3'],
  );
});
