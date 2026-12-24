// Changing several transactions at once from Activity, and undoing it. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { MAX_BULK_TRANSACTIONS } from '../../src/config/constants.ts';
import { buildTestWiring } from '../wiring.ts';

const TODAY = '2026-11-20';

function setUp() {
  const db = openDatabase(':memory:');
  db.exec(`INSERT INTO items (item_id, access_token_enc) VALUES ('i', 'x');
    INSERT INTO accounts (account_id, item_id, name, type) VALUES ('a', 'i', 'Checking', 'depository');
    INSERT INTO funds (id, name) VALUES (1, 'Car'), (2, 'Gifts');`);
  const { stores, services } = buildTestWiring(db);
  const category = (name: string) =>
    (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number }).id;
  const insert = db.prepare(`INSERT INTO transactions
    (transaction_id, account_id, date, name, merchant_name, amount, plaid_category_primary)
    VALUES (?, 'a', '2026-11-05', ?, ?, ?, ?)`);
  const add = (id: string, merchant: string, amount: number, primary = 'GENERAL_MERCHANDISE') =>
    insert.run(id, merchant.toUpperCase(), merchant, amount, primary);
  // Everything a bulk change can touch, for every transaction.
  const state = () =>
    db
      .prepare(
        `SELECT transaction_id, category_id, category_source, fund_id, fund_source, hidden, tag
         FROM transactions LEFT JOIN tax_tags USING (transaction_id) ORDER BY transaction_id`,
      )
      .all()
      .map((r) => ({ ...r }));
  return { db, stores, services, svc: services.transactionService, category, add, state };
}

// One the bank sorted, one a rule sorted (with a fund), one you set by hand (with a fund and a tag).
function threeKinds() {
  const s = setUp();
  s.add('bank', 'Amazon', 20);
  s.add('rule', 'Shell', 30, 'TRANSPORTATION');
  s.add('hand', 'Etsy', 40);
  s.add('other', 'Amazon', 50);
  s.services.ruleService.addRule({ pattern: 'Shell', category_id: s.category('Travel'), fund_id: 1 }, TODAY);
  s.svc.changeTransactionCategory('hand', { category_id: s.category('Health') }, TODAY);
  s.svc.changeTransactionFund('hand', { fund_id: 2 }, TODAY);
  s.stores.transactions.setTransactionTaxTag('hand', 'none');
  return s;
}

test('sets the category, fund, tax tag and hidden of the ones picked, and Undo puts each back', () => {
  const { svc, category, state } = threeKinds();
  const was = state();
  const groceries = category('Groceries');
  const res = svc.changeTransactions(
    {
      ids: ['bank', 'rule', 'hand', 'hand'],
      category_id: groceries,
      fund_id: null,
      tax_tag: 'medical',
      hidden: true,
    },
    1,
  );
  assert.deepEqual([res.changed, res.kept, res.missing], [3, 0, 0]);
  const now = state();
  for (const id of ['bank', 'rule', 'hand']) {
    assert.deepEqual(
      now.find((t) => t.transaction_id === id),
      {
        transaction_id: id,
        category_id: groceries,
        category_source: 'user',
        fund_id: null,
        fund_source: 'user',
        hidden: 1,
        tag: 'medical',
      },
    );
  }
  assert.deepEqual(
    now.find((t) => t.transaction_id === 'other'),
    was.find((t) => t.transaction_id === 'other'),
  );

  assert.deepEqual(svc.restoreTransactions({ transactions: res.before }, 1), { restored: 3 });
  assert.deepEqual(state(), was);
});

test('a field left out keeps its value, before and after Undo', () => {
  const { svc, category, state } = threeKinds();
  const was = state();
  const res = svc.changeTransactions({ ids: ['hand', 'rule'], category_id: category('Groceries') }, 1);
  assert.deepEqual(res.before, [
    { transaction_id: 'hand', category_id: category('Health') },
    { transaction_id: 'rule', category_id: null },
  ]);
  const same = ({ category_id: _c, category_source: _s, ...rest }: Record<string, unknown>) => rest;
  assert.deepEqual(state().map(same), was.map(same));
  svc.restoreTransactions({ transactions: res.before }, 1);
  assert.deepEqual(state(), was);
});

test('split charges and ones someone owes you for keep their parts, category and fund', () => {
  const { services, svc, stores, category, add } = setUp();
  add('split', 'Target', 100);
  add('owed', 'Dinner', 60);
  add('plain', 'Target', 10);
  const [groceries, shopping] = [category('Groceries'), category('Shopping')];
  services.splitService.saveSplits('split', [
    { category_id: groceries, amount: 70 },
    { category_id: shopping, amount: 30 },
  ]);
  services.splitService.saveSplits('owed', [{ category_id: shopping, amount: 60, owed_by: 'Sam' }]);
  const parts = () => ['split', 'owed'].map((id) => stores.transactionSplits.getSplitsInOrder(id));
  const was = parts();

  const ids = ['split', 'owed', 'plain'];
  const res = svc.changeTransactions({ ids, category_id: category('Transfers'), fund_id: 1 }, 1);
  assert.deepEqual([res.changed, res.kept], [1, 2]);
  assert.deepEqual(parts(), was);
  assert.equal(stores.transactions.getTransactionFund('split')?.fund_id, null);

  // Hidden and the tax tag belong to the whole charge.
  const hid = svc.changeTransactions({ ids, category_id: groceries, hidden: true, tax_tag: 'charity' }, 1);
  assert.deepEqual([hid.changed, hid.kept], [3, 2]);
  assert.equal(stores.transactions.getTransactionById('split')?.hidden, 1);
  assert.equal(stores.transactions.getTransactionTaxTag('owed'), 'charity');
  assert.deepEqual(parts(), was);
  svc.restoreTransactions({ transactions: hid.before }, 1);
  assert.equal(stores.transactions.getTransactionById('split')?.hidden, 0);
  assert.equal(stores.transactions.getTransactionTaxTag('owed'), null);
});

test('one a sync replaced is counted as missing, and left out of Undo', () => {
  const { svc, stores, category, add } = setUp();
  add('here', 'Amazon', 10);
  add('leaves', 'Amazon', 11);
  const res = svc.changeTransactions({ ids: ['here', 'leaves', 'gone'], category_id: category('Travel') }, 1);
  assert.deepEqual([res.changed, res.missing], [2, 1]);
  stores.transactions.deleteTransaction('leaves');
  assert.deepEqual(svc.restoreTransactions({ transactions: res.before }, 1), { restored: 1 });
});

test('a bad change is refused and nothing is saved', () => {
  const { svc, category, state } = threeKinds();
  const was = state();
  const ids = ['bank', 'hand'];
  const groceries = category('Groceries');
  const refused: [Record<string, unknown> | undefined, RegExp][] = [
    [undefined, /at least one/],
    [{ ids: [], hidden: true }, /at least one/],
    [{ ids: 'bank', hidden: true }, /at least one/],
    [{ ids: Array.from({ length: MAX_BULK_TRANSACTIONS + 1 }, (_, i) => `t${i}`), hidden: true }, /At most 200/],
    [{ ids }, /something to change/],
    [{ ids, category_id: 9999 }, /category/],
    [{ ids, category_id: null }, /category/],
    [{ ids, category_id: groceries, fund_id: 99 }, /fund/],
    [{ ids, category_id: groceries, fund_id: 'auto' }, /fund/],
    [{ ids, category_id: groceries, tax_tag: 'nope' }, /tax tag/],
    [{ ids, category_id: groceries, tax_tag: null }, /tax tag/],
    [{ ids, category_id: groceries, hidden: 1 }, /hidden/],
  ];
  for (const [body, message] of refused) {
    assert.throws(() => svc.changeTransactions(body, 1), { status: 400, message });
  }
  assert.throws(() => svc.restoreTransactions({ transactions: [null] }, 1), { status: 400 });
  assert.throws(
    () =>
      svc.restoreTransactions(
        {
          transactions: [
            { transaction_id: 'bank', hidden: true },
            { transaction_id: 'hand', category_id: 9999 },
          ],
        },
        1,
      ),
    { status: 400 },
  );
  assert.deepEqual(state(), was);
});

test('the biggest Undo fits in a request', () => {
  const { svc, category, add } = setUp();
  // Longer than the ids banks send (Plaid's are 37 characters).
  const ids = Array.from({ length: MAX_BULK_TRANSACTIONS }, (_, i) => `${'x'.repeat(90)}${i}`);
  for (const id of ids) add(id, 'Amazon', 10);
  const { before } = svc.changeTransactions(
    {
      ids,
      category_id: category('Travel'),
      fund_id: 1,
      tax_tag: 'medical',
      hidden: true,
    },
    1,
  );
  assert.equal(before.length, MAX_BULK_TRANSACTIONS);
  assert.ok(JSON.stringify({ transactions: before }).length < 100 * 1024);
});
