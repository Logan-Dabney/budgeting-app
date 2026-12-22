import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import { encrypt, decrypt } from '../../src/utils/crypto.ts';
import { plaidClient } from '../../src/clients/plaid/plaid-client.ts';

const config = {
  appPasscode: 'test-pass',
  encryptionKey: randomBytes(32),
  plaidEnv: 'sandbox',
};

const txn = (id, amount, extra = {}) => ({
  transaction_id: id,
  account_id: 'acc1',
  date: '2026-11-15',
  name: `Txn ${id}`,
  merchant_name: null,
  amount,
  pending: false,
  iso_currency_code: 'USD',
  personal_finance_category: {
    primary: 'FOOD_AND_DRINK',
    detailed: 'FOOD_AND_DRINK_GROCERIES',
    confidence_level: 'HIGH',
  },
  ...extra,
});

function fakePlaid() {
  const pages = [
    { added: [txn('t1', 12.5), txn('t2', 40)], modified: [], removed: [], has_more: true, next_cursor: 'c1' },
    { added: [txn('t3', -1000)], modified: [], removed: [], has_more: false, next_cursor: 'c2' },
    { added: [], modified: [txn('t1', 13)], removed: [{ transaction_id: 't2' }], has_more: false, next_cursor: 'c3' },
  ];
  const calls = { sync: [] };
  return {
    calls,
    linkTokenCreate: async (req) => {
      calls.link = req;
      return { data: { link_token: 'link-123', expiration: 'x' } };
    },
    itemPublicTokenExchange: async () => ({ data: { item_id: 'item1', access_token: 'access-secret' } }),
    transactionsSync: async ({ access_token, cursor }) => {
      assert.equal(access_token, 'access-secret');
      calls.sync.push(cursor ?? null);
      const index = { null: 0, c1: 1, c2: 2 }[cursor ?? null];
      return { data: { ...pages[index], accounts: [] } };
    },
    accountsGet: async () => ({
      data: {
        accounts: [
          {
            account_id: 'acc1',
            name: 'Checking',
            mask: '0000',
            type: 'depository',
            subtype: 'checking',
            balances: { current: 1200, available: 1100, iso_currency_code: 'USD' },
          },
        ],
      },
    }),
    investmentsHoldingsGet: async () => ({
      data: {
        accounts: [{ account_id: 'inv1', name: 'Brokerage', type: 'investment', balances: { current: 5000 } }],
        holdings: [
          {
            account_id: 'inv1',
            security_id: 's1',
            quantity: 10,
            institution_price: 500,
            institution_value: 5000,
            cost_basis: 4000,
          },
        ],
        securities: [{ security_id: 's1', ticker_symbol: 'VTI', name: 'Total Market ETF', type: 'etf' }],
      },
    }),
    investmentsTransactionsGet: async ({ options }) => {
      calls.invTxns = (calls.invTxns ?? 0) + 1;
      const all = [
        {
          investment_transaction_id: 'it1',
          account_id: 'inv1',
          security_id: 's1',
          date: '2026-11-01',
          name: 'Buy VTI',
          type: 'buy',
          subtype: 'buy',
          quantity: 2,
          price: 480,
          amount: 960,
        },
        {
          investment_transaction_id: 'it2',
          account_id: 'inv1',
          security_id: 's1',
          date: '2026-11-20',
          name: 'VTI dividend',
          type: 'cash',
          subtype: 'dividend',
          quantity: 0,
          price: 0,
          amount: -12.34,
        },
      ];
      // One per page, to exercise paging.
      return {
        data: {
          investment_transactions: all.slice(options.offset, options.offset + 1),
          total_investment_transactions: all.length,
          securities: [],
        },
      };
    },
    itemRemove: async () => ({ data: {} }),
  };
}

async function start(plaid) {
  const db = openDatabase(':memory:');
  // A stand-in for Plaid's SDK behind the real client, so Plaid failures arrive as PlaidError.
  const app = createApp({ ...buildTestWiring(db, { plaid: plaidClient(plaid), config }), getConfig: () => config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, auth = true) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Passcode test-pass' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return { db, server, call };
}

test('encrypt/decrypt round trip', () => {
  const key = randomBytes(32);
  const sealed = encrypt('hello', key);
  assert.notEqual(sealed, 'hello');
  assert.equal(decrypt(sealed, key), 'hello');
});

test('rejects requests without the passcode', async (t) => {
  const { server, call } = await start(fakePlaid());
  t.after(() => server.close());
  assert.equal((await call('GET', '/api/accounts', null, false)).status, 401);
  assert.equal((await call('GET', '/api/health', null, false)).status, 200);
});

test('link, sync pages, then apply modified and removed transactions', async (t) => {
  const plaid = fakePlaid();
  const { db, server, call } = await start(plaid);
  t.after(() => server.close());

  const token = await call('POST', '/api/link/token', { kind: 'bank' });
  assert.equal(token.body.link_token, 'link-123');
  assert.deepEqual(plaid.calls.link.products, ['transactions']);

  const linked = await call('POST', '/api/link/exchange', {
    public_token: 'public-x',
    institution: { institution_id: 'ins_1', name: 'Test Bank' },
  });
  assert.equal(linked.status, 200);
  assert.deepEqual(linked.body.sync, { added: 3, modified: 0, removed: 0 });

  // Access token is stored encrypted, never in plain text.
  const stored = db.prepare('SELECT access_token_enc, cursor FROM items').get();
  assert.ok(!stored.access_token_enc.includes('access-secret'));
  assert.equal(stored.cursor, 'c2');

  // A user-chosen category survives Plaid updating the transaction.
  db.prepare(
    "UPDATE transactions SET category_id = (SELECT id FROM categories WHERE name = 'Travel'), category_source = 'user' WHERE transaction_id = 't1'",
  ).run();

  const sync = await call('POST', '/api/sync');
  assert.deepEqual(sync.body['Test Bank'], { added: 0, modified: 1, removed: 1 });
  assert.deepEqual(plaid.calls.sync, [null, 'c1', 'c2']);

  const txns = (await call('GET', '/api/transactions')).body;
  assert.deepEqual(txns.map((x) => x.transaction_id).sort(), ['t1', 't3']);
  const t1 = txns.find((x) => x.transaction_id === 't1');
  assert.equal(t1.amount, 13);
  assert.equal(t1.category, 'Travel');
  assert.equal(t1.plaid_category_primary, 'FOOD_AND_DRINK');

  const accounts = (await call('GET', '/api/accounts')).body;
  assert.equal(accounts[0].balance_current, 1200);
  assert.equal(accounts[0].institution_name, 'Test Bank');
});

test('investment accounts store holdings', async (t) => {
  const plaid = fakePlaid();
  const { server, call } = await start(plaid);
  t.after(() => server.close());
  const token = await call('POST', '/api/link/token', { kind: 'investments' });
  assert.equal(token.status, 200);
  assert.deepEqual(plaid.calls.link.products, ['investments']);
  const linked = await call('POST', '/api/link/exchange', {
    public_token: 'p',
    kind: 'investments',
    institution: { name: 'Robinhood' },
  });
  assert.deepEqual(linked.body.sync, { holdings: 1, activity: 2 });
  assert.equal(plaid.calls.invTxns, 2);
  const holdings = (await call('GET', '/api/holdings')).body;
  assert.equal(holdings[0].ticker, 'VTI');
  assert.equal(holdings[0].institution_value, 5000);

  const inv = (await call('GET', '/api/investments')).body;
  assert.equal(inv.total, 5000);
  assert.equal(inv.gain, 1000);
  assert.equal(inv.gain_pct, 25);
  assert.deepEqual(
    inv.allocation.map((a) => [a.id, a.pct]),
    [['etfs', 100]],
  );
  assert.equal(inv.holdings[0].avg_cost, 400);
  assert.equal(inv.activity.length, 2);
  assert.equal(inv.activity[0].ticker, 'VTI');
});

test('investment activity failing does not fail the holdings sync', async (t) => {
  const plaid = fakePlaid();
  plaid.investmentsTransactionsGet = async () => {
    throw Object.assign(new Error('x'), {
      response: { data: { error_code: 'PRODUCT_NOT_READY', error_message: 'not ready' } },
    });
  };
  const { server, call } = await start(plaid);
  t.after(() => server.close());
  const linked = await call('POST', '/api/link/exchange', {
    public_token: 'p',
    kind: 'investments',
    institution: { name: 'Robinhood' },
  });
  assert.equal(linked.body.sync.holdings, 1);
  assert.match(linked.body.sync.activity_error, /PRODUCT_NOT_READY/);
  const items = (await call('GET', '/api/items')).body;
  assert.equal(items[0].last_error, null);
  // The encrypted token and the sync cursor never leave the server.
  for (const item of items) assert.ok(!('access_token_enc' in item) && !('cursor' in item));
  for (const account of (await call('GET', '/api/accounts')).body) {
    assert.ok(!('access_token_enc' in account) && !('cursor' in account));
  }
});

test("a failed Plaid call answers 502 with Plaid's message", async (t) => {
  const plaid = fakePlaid();
  plaid.linkTokenCreate = async () => {
    throw Object.assign(new Error('Request failed with status code 400'), {
      config: { headers: { 'PLAID-SECRET': 'not-for-the-app' } },
      response: { data: { error_code: 'INVALID_FIELD', error_message: 'bad field' } },
    });
  };
  const { server, call } = await start(plaid);
  t.after(() => server.close());
  const res = await call('POST', '/api/link/token', {});
  assert.equal(res.status, 502);
  assert.deepEqual(res.body, { error: 'INVALID_FIELD: bad field' });
});

test('a Plaid error is recorded on the item instead of crashing sync', async (t) => {
  const plaid = fakePlaid();
  plaid.transactionsSync = async () => {
    const err = new Error('bad');
    err.response = { data: { error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'login again' } };
    throw err;
  };
  const { server, call } = await start(plaid);
  t.after(() => server.close());
  const linked = await call('POST', '/api/link/exchange', { public_token: 'p', institution: { name: 'Bank' } });
  assert.match(linked.body.sync.error, /ITEM_LOGIN_REQUIRED/);
  const items = (await call('GET', '/api/items')).body;
  assert.match(items[0].last_error, /ITEM_LOGIN_REQUIRED/);
});

test('changing a category with "remember" creates a rule for that merchant', async (t) => {
  const plaid = fakePlaid();
  const { db, server, call } = await start(plaid);
  t.after(() => server.close());
  await call('POST', '/api/link/exchange', { public_token: 'p', institution: { name: 'Bank' } });
  const cats = (await call('GET', '/api/categories')).body;
  const travel = cats.find((c) => c.name === 'Travel');
  const res = await call('PATCH', '/api/transactions/t1', { category_id: travel.id, remember: true });
  assert.equal(res.body.category, 'Travel');
  const rules = (await call('GET', '/api/rules')).body;
  assert.equal(rules[0].pattern, 'Txn t1');
  assert.equal(rules[0].category, 'Travel');
  const summary = (await call('GET', '/api/summary?month=2026-11')).body;
  assert.equal(summary.categories.find((c) => c.name === 'Travel').spent, 12.5);
  const sugg = (await call('GET', '/api/months/2026-11/suggestions')).body;
  assert.ok(Array.isArray(sugg.suggestions));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE category_id IS NULL').get().n, 0);
});

test('a connection saved under a different ENCRYPTION_KEY is flagged, skipped and removable', async (t) => {
  const plaid = fakePlaid();
  const { db, server, call } = await start(plaid);
  t.after(() => server.close());
  await call('POST', '/api/link/exchange', { public_token: 'p', institution: { name: 'Bank' } });
  // Pretend this item was saved with a key that is now lost.
  db.prepare(
    "INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES ('old', ?, 'Old Bank', 'bank')",
  ).run(encrypt('old-token', randomBytes(32)));
  const removed = [];
  plaid.itemRemove = async ({ access_token }) => {
    removed.push(access_token);
    return { data: {} };
  };

  const synced = await call('POST', '/api/sync');
  assert.equal(synced.status, 200);
  assert.match(synced.body['Old Bank'].error, /ENCRYPTION_KEY/);
  assert.ok(!synced.body.Bank.error, 'the readable connection still syncs');
  const items = (await call('GET', '/api/items')).body;
  assert.match(items.find((i) => i.item_id === 'old').last_error, /ENCRYPTION_KEY/);

  const del = await call('DELETE', '/api/items/old');
  assert.deepEqual(del.body, { removed: 'old', plaid_notified: false });
  assert.deepEqual(removed, [], 'Plaid is not called without a readable token');
});

test("a connection Plaid won't answer for can be removed from the app alone", async (t) => {
  const plaid = fakePlaid();
  const { server, call } = await start(plaid);
  t.after(() => server.close());
  await call('POST', '/api/link/exchange', { public_token: 'p', institution: { name: 'Bank' } });
  const [{ item_id: id }] = (await call('GET', '/api/items')).body;
  plaid.itemRemove = async () => {
    throw Object.assign(new Error('400'), {
      response: { data: { error_code: 'INVALID_ACCESS_TOKEN', error_message: 'wrong environment' } },
    });
  };
  assert.equal((await call('DELETE', `/api/items/${id}`)).status, 502);
  assert.equal((await call('GET', '/api/items')).body.length, 1, 'nothing is removed unless asked');
  const del = await call('DELETE', `/api/items/${id}?here_only=true`);
  assert.deepEqual(del.body, { removed: id, plaid_notified: false });
  assert.equal((await call('GET', '/api/items')).body.length, 0);
});
