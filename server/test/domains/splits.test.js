// Split transactions: saving, counting by category everywhere, the tax
// helper, and keeping splits through bank syncs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase, dataFor } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import { encrypt } from '../../src/utils/crypto.ts';
import { taxSummary, taxCsv } from '../../src/domains/taxes/taxes.ts';
import { monthlyReport } from '../../src/domains/insights/report.ts';
import { spendingTrends } from '../../src/domains/insights/trends.ts';
import { syncItem } from '../../src/domains/accounts/sync.ts';
import { fakePlaid } from '../fakes.ts';
import { plaidClient } from '../../src/clients/plaid/plaid-client.ts';

const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox', timezone: 'UTC' };

function setup() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('i', ?, 'Bank')").run(
    encrypt('access', config.encryptionKey),
  );
  db.prepare(
    "INSERT INTO accounts (account_id, item_id, name, type) VALUES ('a', 'i', 'Checking', 'depository')",
  ).run();
  const add = (id, date, name, amount, primary, detailed = null) =>
    db
      .prepare(
        `INSERT INTO transactions (transaction_id, account_id, date, name, amount,
      plaid_category_primary, plaid_category_detailed) VALUES (?, 'a', ?, ?, ?, ?, ?)`,
      )
      .run(id, date, name, amount, primary, detailed);
  const cat = (name) => db.prepare('SELECT id FROM categories WHERE name = ?').get(name).id;
  add('pay', '2026-11-01', 'Paycheck', -3000, 'INCOME');
  add('target', '2026-11-10', 'TARGET 1234', 120, 'GENERAL_MERCHANDISE');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  return { db, add, cat };
}

const spentIn = (summary, name) => summary.categories.find((c) => c.name === name).spent;

test("a split counts toward each part's category, not the whole charge's", () => {
  const { db, cat } = setup();
  assert.equal(spentIn(buildTestWiring(db).services.budgetService.getMonthSummary('2026-11'), 'Shopping'), 120);
  buildTestWiring(db).services.splitService.saveSplits('target', [
    { category_id: cat('Groceries'), amount: 70 },
    { category_id: cat('Shopping'), amount: 30.5 },
    { category_id: cat('Health'), amount: 19.5, note: 'Allergy meds' },
  ]);
  const s = buildTestWiring(db).services.budgetService.getMonthSummary('2026-11');
  assert.equal(spentIn(s, 'Groceries'), 70);
  assert.equal(spentIn(s, 'Shopping'), 30.5);
  assert.equal(spentIn(s, 'Health'), 19.5);
  assert.equal(s.spent, 120);

  // Trends and the monthly report see the same parts.
  const trends = spendingTrends(dataFor(db), '2026-12-01');
  assert.ok(trends);
  const report = monthlyReport(dataFor(db), '2026-11');
  assert.equal(report.categories.find((c) => c.name === 'Groceries').spent, 70);
  // ...but a purchase is still one purchase.
  assert.deepEqual(
    report.top_merchants.map((m) => [m.name, m.amount, m.count]),
    [['TARGET 1234', 120, 1]],
  );
  assert.equal(report.biggest[0].amount, 120);

  // A category moved to by hand replaces the split... via the API (below). Un-split here.
  buildTestWiring(db).services.splitService.saveSplits('target', []);
  assert.equal(spentIn(buildTestWiring(db).services.budgetService.getMonthSummary('2026-11'), 'Shopping'), 120);
});

test('the parts must add up to the charge', () => {
  const { db, cat } = setup();
  assert.throws(
    () =>
      buildTestWiring(db).services.splitService.saveSplits('target', [
        { category_id: cat('Groceries'), amount: 70 },
        { category_id: cat('Shopping'), amount: 40 },
      ]),
    /add up to \$110\.00, not \$120\.00 \(\$10\.00 left\)/,
  );
  assert.throws(
    () =>
      buildTestWiring(db).services.splitService.saveSplits('target', [{ category_id: cat('Groceries'), amount: 120 }]),
    /at least two/,
  );
  assert.throws(
    () =>
      buildTestWiring(db).services.splitService.saveSplits('target', [
        { category_id: 9999, amount: 60 },
        { category_id: cat('Shopping'), amount: 60 },
      ]),
    /category/,
  );
  assert.throws(
    () =>
      buildTestWiring(db).services.splitService.saveSplits('target', [
        { category_id: cat('Groceries'), amount: 120 },
        { category_id: cat('Shopping'), amount: 0 },
      ]),
    /amount/,
  );
  // Floating point: 0.1 + 0.2 is fine.
  db.prepare("UPDATE transactions SET amount = 0.3 WHERE transaction_id = 'target'").run();
  assert.equal(
    buildTestWiring(db).services.splitService.saveSplits('target', [
      { category_id: cat('Groceries'), amount: 0.1 },
      { category_id: cat('Shopping'), amount: 0.2 },
    ]).length,
    2,
  );
});

test('a changed amount scales the parts', () => {
  const { db, cat } = setup();
  buildTestWiring(db).services.splitService.saveSplits('target', [
    { category_id: cat('Groceries'), amount: 90 },
    { category_id: cat('Shopping'), amount: 30 },
  ]);
  db.prepare("UPDATE transactions SET amount = 100 WHERE transaction_id = 'target'").run();
  assert.equal(buildTestWiring(db).services.splitService.rebalanceSplits(), 1);
  const parts = db
    .prepare("SELECT amount FROM transaction_splits WHERE transaction_id = 'target' ORDER BY sort_order")
    .all();
  assert.deepEqual(
    parts.map((p) => p.amount),
    [75, 25],
  );
  // Odd cents go on the biggest part.
  db.prepare("UPDATE transactions SET amount = 100.01 WHERE transaction_id = 'target'").run();
  buildTestWiring(db).services.splitService.rebalanceSplits();
  const again = db
    .prepare("SELECT amount FROM transaction_splits WHERE transaction_id = 'target' ORDER BY sort_order")
    .all();
  assert.deepEqual(
    again.map((p) => p.amount),
    [75.01, 25],
  );
});

test('the tax helper counts only the tagged part', () => {
  const { db, add, cat } = setup();
  add('cvs', '2026-11-12', 'CVS PHARMACY', 80, 'MEDICAL', 'MEDICAL_PRIMARY_CARE');
  add('church', '2026-11-13', 'GRACE CHURCH', 200, 'GOVERNMENT_AND_NON_PROFIT', 'GOVERNMENT_AND_NON_PROFIT_DONATIONS');
  buildTestWiring(db).services.ruleService.categorizeAllTransactions();
  // A pharmacy run: $50 of it is a prescription, the rest snacks.
  buildTestWiring(db).services.splitService.saveSplits('cvs', [
    { category_id: cat('Health'), amount: 50, tax_tag: 'medical' },
    { category_id: cat('Groceries'), amount: 30, tax_tag: 'none' },
  ]);
  // A donation split for budgeting only: every part keeps the transaction's tag.
  buildTestWiring(db).services.splitService.saveSplits('church', [
    { category_id: cat('Bills & Services'), amount: 150 },
    { category_id: cat('Entertainment'), amount: 50 },
  ]);
  const s = taxSummary(dataFor(db), 2026, '2026-12-01');
  assert.equal(s.deductions.medical.total, 50);
  assert.equal(s.deductions.medical.items[0].split_of, 80);
  assert.equal(s.deductions.charity.total, 200);
  assert.match(taxCsv(s), /Part of a \$80\.00 split/);
});

test('API: split, list, filter by category, and un-split by picking one category', async (t) => {
  const { db, cat } = setup();
  const app = createApp({ ...buildTestWiring(db), plaid: fakePlaid(), config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  const call = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Passcode test-pass' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };

  const bad = await call('PUT', '/api/transactions/target/splits', {
    splits: [
      { category_id: cat('Groceries'), amount: 1 },
      { category_id: cat('Shopping'), amount: 1 },
    ],
  });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /add up/);
  assert.equal((await call('PUT', '/api/transactions/nope/splits', { splits: [] })).status, 404);

  const ok = await call('PUT', '/api/transactions/target/splits', {
    splits: [
      { category_id: cat('Groceries'), amount: 100 },
      { category_id: cat('Shopping'), amount: 20, note: 'Socks' },
    ],
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(
    ok.body.splits.map((s) => [s.category, s.amount, s.note]),
    [
      ['Groceries', 100, null],
      ['Shopping', 20, 'Socks'],
    ],
  );

  const all = (await call('GET', '/api/transactions')).body;
  assert.equal(all.find((x) => x.transaction_id === 'target').splits.length, 2);
  const groceries = (await call('GET', `/api/transactions?category_id=${cat('Groceries')}`)).body;
  assert.deepEqual(
    groceries.map((x) => [x.transaction_id, x.category_amount]),
    [['target', 100]],
  );
  // Shopping was the whole charge's category; now only its part counts.
  const shopping = (await call('GET', `/api/transactions?category_id=${cat('Shopping')}`)).body;
  assert.deepEqual(
    shopping.map((x) => [x.transaction_id, x.category_amount]),
    [['target', 20]],
  );
  assert.equal((await call('GET', `/api/transactions?category_id=${cat('Health')}`)).body.length, 0);

  // Tag one part for taxes.
  const partId = ok.body.splits[1].id;
  assert.equal((await call('PUT', `/api/transactions/target/splits/${partId}/tax`, { tag: 'charity' })).status, 200);
  assert.equal((await call('PUT', `/api/transactions/target/splits/${partId}/tax`, { tag: 'bogus' })).status, 400);
  assert.equal((await call('PUT', `/api/transactions/other/splits/${partId}/tax`, { tag: 'charity' })).status, 404);
  assert.equal(taxSummary(dataFor(db), 2026, '2026-12-01').deductions.charity.total, 20);

  // Deleting a category moves its parts to Uncategorized.
  await call('DELETE', `/api/categories/${cat('Groceries')}`);
  const parts = db
    .prepare('SELECT c.name FROM transaction_splits s JOIN categories c ON c.id = s.category_id ORDER BY s.sort_order')
    .all();
  assert.deepEqual(
    parts.map((p) => p.name),
    ['Uncategorized', 'Shopping'],
  );

  const picked = await call('PATCH', '/api/transactions/target', { category_id: cat('Travel') });
  assert.deepEqual(picked.body.splits, []);
  assert.equal(spentIn(buildTestWiring(db).services.budgetService.getMonthSummary('2026-11'), 'Travel'), 120);
});

test('a split survives Plaid updating the charge and the pending charge posting', async () => {
  const { db, cat } = setup();
  db.prepare("UPDATE transactions SET pending = 1 WHERE transaction_id = 'target'").run();
  buildTestWiring(db).services.splitService.saveSplits('target', [
    { category_id: cat('Groceries'), amount: 80 },
    { category_id: cat('Shopping'), amount: 40 },
  ]);
  const base = {
    account_id: 'a',
    date: '2026-11-11',
    name: 'TARGET 1234',
    merchant_name: 'Target',
    iso_currency_code: 'USD',
    personal_finance_category: { primary: 'GENERAL_MERCHANDISE', detailed: 'GENERAL_MERCHANDISE_SUPERSTORES' },
  };
  let page = 0;
  const pages = [
    // First Plaid tweaks the pending charge (name, same amount).
    { added: [], modified: [{ ...base, transaction_id: 'target', amount: 120, pending: true }], removed: [] },
    // Then it posts under a new id for a little more.
    {
      added: [{ ...base, transaction_id: 'posted', pending_transaction_id: 'target', amount: 150, pending: false }],
      modified: [],
      removed: [{ transaction_id: 'target' }],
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
  const item = () => db.prepare("SELECT * FROM items WHERE item_id = 'i'").get();
  await syncItem(dataFor(db), plaidClient(plaid).sync, config.encryptionKey, item());
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM transaction_splits WHERE transaction_id = 'target'").get().n, 2);

  const r = await syncItem(dataFor(db), plaidClient(plaid).sync, config.encryptionKey, item());
  assert.equal(r.error, undefined);
  const parts = db.prepare('SELECT transaction_id, amount FROM transaction_splits ORDER BY sort_order').all();
  assert.deepEqual(
    parts.map((p) => [p.transaction_id, p.amount]),
    [
      ['posted', 100],
      ['posted', 50],
    ],
  );
  const s = buildTestWiring(db).services.budgetService.getMonthSummary('2026-11');
  assert.equal(spentIn(s, 'Groceries'), 100);
  assert.equal(spentIn(s, 'Shopping'), 50);
});
