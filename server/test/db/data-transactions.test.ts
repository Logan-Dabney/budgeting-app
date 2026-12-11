import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildStores } from '../wiring.ts';
import type { SyncedTransaction } from '../../src/db/types/transaction.ts';

function setup() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('item1', 'x', 'Bank')").run();
  db.prepare("INSERT INTO accounts (account_id, item_id, name) VALUES ('acc1', 'item1', 'Checking')").run();
  const row = (id: string) => db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(id);
  const categoryId = (name: string) => db.prepare('SELECT id FROM categories WHERE name = ?').get(name)?.id as number;
  const stores = buildStores(db);
  return {
    db,
    transactions: stores.transactions,
    splits: stores.transactionSplits,
    receipts: stores.receipts,
    taxTags: stores.taxTags,
    reports: stores.reports.transactions,
    row,
    categoryId,
  };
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
  const { transactions, reports, row, categoryId } = setup();
  transactions.upsertSyncedTransaction(plaid());
  assert.equal(transactions.hasTransaction('t1'), true);
  assert.equal(transactions.hasTransaction('nope'), false);
  assert.equal(row('t1')?.pending, 1);

  transactions.setTransactionCategory('t1', categoryId('Shopping'), 'user');
  transactions.upsertSyncedTransaction(plaid({ amount: 90.5, pending: 0, name: 'COSTCO WHOLESALE' }));
  const t = transactions.getTransactionById('t1');
  assert.ok(t);
  assert.equal(t.amount, 90.5);
  assert.equal(t.pending, 0);
  assert.equal(t.name, 'COSTCO WHOLESALE');
  assert.equal(t.category_id, categoryId('Shopping'));
  assert.equal(t.category_source, 'user');
  assert.equal(reports.getTransactionWithCategory('t1')?.category, 'Shopping');
  assert.equal(transactions.getTransactionById('t1')?.amount, 90.5);

  transactions.deleteTransaction('t1');
  assert.equal(row('t1'), undefined);
  assert.equal(transactions.getTransactionById('t1'), undefined);
});

test('categorize sets, releases and counts without touching hand picks it is not asked to', () => {
  const { db, transactions, splits, row, categoryId } = setup();
  transactions.upsertSyncedTransaction(plaid());
  transactions.upsertSyncedTransaction(plaid({ transaction_id: 't2', date: '2026-12-02' }));
  const groceries = categoryId('Groceries');

  assert.deepEqual(
    transactions.getTransactionsWithoutHandPickedCategory().map((t) => t.transaction_id),
    ['t1', 't2'],
  );
  transactions.setTransactionCategory('t1', groceries, 'plaid');
  assert.equal(row('t1')?.category_id, groceries);
  assert.equal(row('t1')?.category_source, 'plaid');

  transactions.setTransactionCategory('t2', categoryId('Shopping'), 'user');
  assert.deepEqual(
    transactions.getTransactionsWithoutHandPickedCategory().map((t) => t.transaction_id),
    ['t1'],
  );
  assert.deepEqual(
    transactions.getTransactionsWithHandPickedCategory().map((t) => t.transaction_id),
    ['t2'],
  );
  // t1 matches "costco", sits elsewhere and wasn't picked by hand.
  assert.equal(transactions.countOtherMatchingTransactions('t2', categoryId('Shopping'), 'costco'), 1);
  assert.equal(transactions.countOtherMatchingTransactions('t2', groceries, 'costco'), 0);

  transactions.releaseCategoryPick('t2');
  assert.equal(row('t2')?.category_source, null);
  assert.equal(row('t2')?.category_id, categoryId('Shopping'));

  // A deleted category: its transactions go back to sorting, its split parts to Uncategorized.
  splits.insertSplit({
    transaction_id: 't1',
    category_id: groceries,
    amount: 40,
    note: null,
    tax_tag: null,
    fund_id: null,
    sort_order: 0,
  });
  splits.insertSplit({
    transaction_id: 't1',
    category_id: groceries,
    amount: 44.12,
    note: null,
    tax_tag: null,
    fund_id: null,
    sort_order: 1,
  });
  db.prepare('DELETE FROM categories WHERE id = ?').run(groceries);
  transactions.releaseCategoryPicksWithoutCategory();
  splits.moveSplitsWithoutCategoryToUncategorized();
  assert.equal(row('t1')?.category_source, null);
  assert.deepEqual(
    db
      .prepare('SELECT category_id FROM transaction_splits ORDER BY id')
      .all()
      .map((s) => s.category_id),
    [categoryId('Uncategorized'), categoryId('Uncategorized')],
  );
});

test('fund assignment: rules, hand picks, carrying to a posted charge', () => {
  const { db, transactions, row } = setup();
  const fund = Number(db.prepare("INSERT INTO funds (name) VALUES ('Car')").run().lastInsertRowid);
  transactions.upsertSyncedTransaction(plaid());
  transactions.upsertSyncedTransaction(plaid({ transaction_id: 't2' }));

  transactions.setTransactionFund('t1', fund, 'rule');
  assert.deepEqual({ ...transactions.getTransactionFund('t1') }, { fund_id: fund, fund_source: 'rule' });
  const t1Fund = transactions.getTransactionFund('t1');
  assert.ok(t1Fund);
  assert.notEqual(t1Fund.fund_source, 'user');

  transactions.setTransactionFund('t1', fund, 'user');
  assert.deepEqual({ ...transactions.getTransactionFund('t1') }, { fund_id: fund, fund_source: 'user' });
  assert.deepEqual(
    transactions.getTransactionsWithoutHandPickedFund().map((t) => t.transaction_id),
    ['t2'],
  );

  // Carrying never overwrites a hand pick.
  transactions.setTransactionFundUnlessPickedByHand('t2', fund, 'user');
  assert.equal(row('t2')?.fund_id, fund);
  transactions.setTransactionFundUnlessPickedByHand('t2', null, null);
  assert.equal(row('t2')?.fund_id, fund);

  transactions.setTransactionFund('t2', null, null);
  assert.equal(row('t2')?.fund_id, null);
  assert.equal(row('t2')?.fund_source, null);

  transactions.clearFundSourcesForFunds([fund]);
  assert.equal(row('t1')?.fund_source, null);
  assert.equal(row('t1')?.fund_id, fund);
  assert.equal(transactions.hasTransaction('t1'), true);
});

test('a split round-trip: insert, read, tag, carry to the posted charge, rebalance, clear', () => {
  const { db, transactions, splits, reports, categoryId } = setup();
  transactions.upsertSyncedTransaction(plaid({ amount: 100 }));
  transactions.upsertSyncedTransaction(plaid({ transaction_id: 't2', amount: 110 }));
  const groceries = categoryId('Groceries');
  const shopping = categoryId('Shopping');

  splits.insertSplit({
    transaction_id: 't1',
    category_id: groceries,
    amount: 60,
    note: 'food',
    tax_tag: null,
    fund_id: null,
    sort_order: 0,
  });
  splits.insertSplit({
    transaction_id: 't1',
    category_id: shopping,
    amount: 40,
    note: null,
    tax_tag: 'charity',
    fund_id: null,
    sort_order: 1,
  });
  const parts = reports.getSplitPartsInOrder('t1');
  assert.deepEqual(
    parts.map((p) => [p.category, p.amount, p.note, p.tax_tag]),
    [
      ['Groceries', 60, 'food', null],
      ['Shopping', 40, null, 'charity'],
    ],
  );
  assert.equal(splits.setSplitTaxTag('t1', parts[0].id, 'medical'), 1);
  assert.equal(splits.setSplitTaxTag('t2', parts[0].id, 'medical'), 0);
  assert.equal(reports.getSplitPartsOfTransactionsInOrder(['t1', 't2'])[0].tax_tag, 'medical');

  splits.moveSplitsToPosted('t1', 't2');
  assert.deepEqual(reports.getSplitPartsInOrder('t1'), []);
  assert.deepEqual(
    reports.getSplitPartsOfTransactionsInOrder(['t1', 't2']).map((p) => p.transaction_id),
    ['t2', 't2'],
  );
  assert.deepEqual(
    reports.getUnbalancedSplitTransactions().map((t) => ({ ...t })),
    [{ transaction_id: 't2', amount: 110 }],
  );
  const amounts = splits.getSplitAmountsInOrder('t2');
  splits.setSplitAmount(amounts[0].id, 66);
  splits.setSplitAmount(amounts[1].id, 44);
  assert.deepEqual(reports.getUnbalancedSplitTransactions(), []);

  splits.deleteSplitsOfTransaction('t2');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transaction_splits').get()?.n, 0);
});

test('a receipt round-trip: insert, list, read, move, remove', () => {
  const { db, transactions, receipts } = setup();
  transactions.upsertSyncedTransaction(plaid());
  transactions.upsertSyncedTransaction(plaid({ transaction_id: 't2' }));
  const photo = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);

  const id = receipts.insertReceipt({ transaction_id: 't1', mime: 'image/jpeg', bytes: photo.length, data: photo });
  assert.equal(receipts.countReceiptsForTransaction('t1'), 1);
  assert.equal(receipts.getReceiptById(id)?.bytes, photo.length);
  assert.deepEqual(
    receipts.getReceiptsForTransaction('t1').map((r) => r.id),
    [id],
  );
  const stored = receipts.getReceiptPhoto(id);
  assert.ok(stored);
  assert.deepEqual(Buffer.from(stored.data), photo);

  receipts.moveReceipts('t1', 't2');
  assert.equal(receipts.countReceiptsForTransaction('t1'), 0);
  assert.equal(db.prepare('SELECT transaction_id FROM receipts WHERE id = ?').get(id)?.transaction_id, 't2');

  // Delete marks it; reads leave it out until Undo puts it back; a purge removes it for good.
  assert.equal(receipts.markReceiptDeleted(id, '2026-12-11 10:00:00'), true);
  assert.equal(receipts.markReceiptDeleted(id, '2026-12-11 10:00:01'), false);
  assert.equal(receipts.getReceiptPhoto(id), undefined);
  assert.equal(receipts.getReceiptById(id), undefined);
  assert.equal(receipts.countReceiptsForTransaction('t2'), 0);
  assert.deepEqual(receipts.getReceiptsForTransaction('t2'), []);
  assert.equal(receipts.restoreReceipt(id), true);
  assert.equal(receipts.restoreReceipt(id), false);
  assert.equal(receipts.getReceiptById(id)?.id, id);

  assert.equal(receipts.markReceiptDeleted(id, '2026-12-11 10:00:00'), true);
  assert.equal(receipts.purgeDeletedReceipts('2026-12-11 09:59:59'), 0);
  assert.equal(receipts.purgeDeletedReceipts('2026-12-11 10:00:00'), 1);
  assert.equal(receipts.restoreReceipt(id), false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM receipts').get()?.n, 0);
});

test('tax tags: set, change and clear', () => {
  const { db, transactions, taxTags } = setup();
  transactions.upsertSyncedTransaction(plaid());
  const tag = () => db.prepare("SELECT tag FROM tax_tags WHERE transaction_id = 't1'").get()?.tag;

  taxTags.upsertTaxTag('t1', 'medical');
  assert.equal(tag(), 'medical');
  taxTags.upsertTaxTag('t1', 'none');
  assert.equal(tag(), 'none');
  taxTags.deleteTaxTag('t1');
  assert.equal(tag(), undefined);
});

test('named writes store every column: a synced transaction, a split part, a receipt', () => {
  const { db, transactions, splits, receipts, row, categoryId } = setup();
  const synced = plaid({
    transaction_id: 'full',
    date: '2026-11-20',
    authorized_date: '2026-11-19',
    name: 'SHELL OIL 123',
    merchant_name: 'Shell',
    amount: 41.07,
    iso_currency_code: 'CAD',
    pending: 0,
    plaid_category_primary: 'TRANSPORTATION',
    plaid_category_detailed: 'TRANSPORTATION_GAS',
    plaid_category_confidence: 'VERY_HIGH',
  });
  transactions.upsertSyncedTransaction(synced);
  const saved = row('full');
  assert.ok(saved);
  assert.deepEqual(Object.fromEntries(Object.keys(synced).map((k) => [k, saved[k]])), synced);

  const fund = Number(db.prepare("INSERT INTO funds (name) VALUES ('Car')").run().lastInsertRowid);
  splits.insertSplit({
    transaction_id: 'full',
    category_id: categoryId('Transportation'),
    amount: 41.07,
    note: 'gas',
    tax_tag: 'business',
    fund_id: fund,
    sort_order: 7,
  });
  assert.deepEqual(
    {
      ...db
        .prepare(
          "SELECT transaction_id, category_id, amount, note, tax_tag, fund_id, sort_order FROM transaction_splits WHERE transaction_id = 'full'",
        )
        .get(),
    },
    {
      transaction_id: 'full',
      category_id: categoryId('Transportation'),
      amount: 41.07,
      note: 'gas',
      tax_tag: 'business',
      fund_id: fund,
      sort_order: 7,
    },
  );

  const photo = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  const id = receipts.insertReceipt({ transaction_id: 'full', mime: 'image/png', bytes: 4, data: photo });
  const info = receipts.getReceiptById(id);
  assert.ok(info);
  assert.deepEqual([info.transaction_id, info.mime, info.bytes], ['full', 'image/png', 4]);
});

test('a sync keeps a fund you picked by hand', () => {
  const { db, transactions, row } = setup();
  const fund = Number(db.prepare("INSERT INTO funds (name) VALUES ('Car')").run().lastInsertRowid);
  transactions.upsertSyncedTransaction(plaid());
  transactions.setTransactionFund('t1', fund, 'user');
  transactions.upsertSyncedTransaction(plaid({ amount: 90.5, pending: 0 }));
  assert.deepEqual([row('t1')?.fund_id, row('t1')?.fund_source, row('t1')?.amount], [fund, 'user', 90.5]);
});
