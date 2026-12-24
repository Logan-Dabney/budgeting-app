import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { dropViews } from '../../src/db/schema.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring, OWNER_ID } from '../wiring.ts';
import { loadConfig, isDemoMode, DEMO_PASSCODE } from '../../src/config/config.ts';
import { VERSION } from '../../src/config/version.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encrypt } from '../../src/utils/crypto.ts';
import { localToday, addDays } from '../../src/utils/dates.ts';
import { createServerPlaidClient } from '../../src/clients/plaid/plaid-client.ts';
import { fakePlaid } from '../fakes.ts';

const demoFor = (db) => buildTestWiring(db).services.demoService;

test('DEMO_MODE fills in everything Plaid and the passcode need', () => {
  assert.equal(isDemoMode({ DEMO_MODE: 'true' }), true);
  assert.equal(isDemoMode({ DEMO_MODE: '1' }), true);
  assert.equal(isDemoMode({ DEMO_MODE: 'false' }), false);
  assert.equal(isDemoMode({}), false);

  const config = loadConfig({ DEMO_MODE: 'true' });
  assert.equal(config.demo, true);
  assert.equal(config.appPasscode, DEMO_PASSCODE);
  assert.equal(config.demoPasscodeHint, DEMO_PASSCODE);
  assert.equal(config.encryptionKey.length, 32);

  // A passcode you set yourself wins and is never shown.
  const own = loadConfig({ DEMO_MODE: 'true', APP_PASSCODE: 'my-own-long-passcode' });
  assert.equal(own.appPasscode, 'my-own-long-passcode');
  assert.equal(own.demoPasscodeHint, '');

  // Without demo mode the usual settings are still required.
  assert.throws(() => loadConfig({}), /PLAID_CLIENT_ID|ENCRYPTION_KEY/);
  assert.match(VERSION, /^\d+\.\d+\.\d+/);
});

test('seeds demo data, and clears it again', () => {
  const db = openDatabase(':memory:');
  const { services } = buildTestWiring(db);
  const demo = services.demoService;
  const n = demo.seedDemoData();
  assert.ok(n > 50, `expected many transactions, got ${n}`);
  assert.equal(demo.hasDemoData(), true);
  // A few are left to check, not every one there is.
  const [last, now] = services.transactionService.getMonthsToCheck(services.dateService.getCurrentMonth(), OWNER_ID);
  assert.ok(last.count + now.count > 0 && last.count + now.count < 15, `${last.count} + ${now.count} to check`);
  assert.ok(db.prepare("SELECT COUNT(*) AS c FROM accounts WHERE item_id LIKE 'demo-%'").get().c >= 5);
  demo.clearDemoData();
  assert.equal(demo.hasDemoData(), false);
});

test('the sample data gives the year in review a year to compare with, whatever month it is', () => {
  const db = openDatabase(':memory:');
  const { services } = buildTestWiring(db);
  services.demoService.seedDemoData();
  const today = services.dateService.getToday();
  // The newest year with a month that is over.
  const year = Number(addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 4));
  const review = services.yearReviewService.getYearReview(year, today);
  assert.equal(review.has_data, true);
  assert.equal(review.totals.uncategorized_in, 0);
  // In February and March the year is too short to compare.
  if (review.months.length >= 3) assert.equal(review.comparison?.is_whole, true);
});

test('demo mode: health says so, linking is off, and Sync leaves demo data alone', async (t) => {
  const db = openDatabase(':memory:');
  const config = loadConfig({ DEMO_MODE: 'true' });
  const plaid = fakePlaid();
  const wiring = buildTestWiring(db, { plaid, config });
  wiring.services.demoService.seedDemoData();
  const app = createApp({ ...wiring, getConfig: () => config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, auth = true) => {
    const res = await fetch(base + path, {
      method,
      headers: auth ? { Authorization: `Passcode ${DEMO_PASSCODE}` } : {},
    });
    return { status: res.status, body: await res.json() };
  };

  const health = await call('GET', '/api/health', false);
  assert.deepEqual(health.body, { ok: true, demo: true, demoPasscode: DEMO_PASSCODE });

  assert.equal((await call('POST', '/api/link/token')).status, 403);
  const sync = await call('POST', '/api/sync');
  assert.equal(sync.status, 200);
  // Removing a demo connection doesn't try to tell Plaid.
  const removed = await call('DELETE', '/api/items/demo-bank');
  assert.equal(removed.status, 200);
  assert.equal(removed.body.plaid_notified, false);
  assert.deepEqual(plaid.calls, []);
});

test('health says little without a login; the version is behind the passcode', async (t) => {
  const db = openDatabase(':memory:');
  const passcode = 'x'.repeat(12);
  const config = { appPasscode: passcode, encryptionKey: randomBytes(32), plaidEnv: 'sandbox' };
  const app = createApp({ ...buildTestWiring(db, { config }), getConfig: () => config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const body = await (await fetch(`${base}/health`)).json();
  assert.deepEqual(body, { ok: true, demo: false });
  assert.equal((await fetch(`${base}/info`)).status, 401);
  const info = await (await fetch(`${base}/info`, { headers: { Authorization: `Passcode ${passcode}` } })).json();
  assert.deepEqual(
    { ...info, today: undefined },
    {
      version: VERSION,
      plaidEnv: 'sandbox',
      demo: false,
      timezone: 'America/Denver',
      person: { id: 1, name: 'Owner', role: 'owner' },
      people: [{ id: 1, name: 'Owner' }],
      today: undefined,
    },
  );
  assert.match(info.today, /^\d{4}-\d{2}-\d{2}$/);
});

// What the seeding writes through the ordinary database methods: the values
// that used to live in demo-only statements in src/db/.
test('seeding fills in rates, mortgage terms, the brokerage balance and the home', () => {
  const db = openDatabase(':memory:');
  const { stores, services } = buildTestWiring(db);
  services.demoService.seedDemoData();
  const today = localToday('America/Denver', new Date());
  const thisMonthFirst = `${today.slice(0, 7)}-01`;
  const [y, m] = today.split('-').map(Number);
  const nextMonthFirst = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  const one = (sql) => ({ ...db.prepare(sql).get() });
  const terms = (id) => one(`SELECT interest_rate, min_payment FROM accounts WHERE account_id = '${id}'`);
  assert.deepEqual(terms('demo-credit'), { interest_rate: 24.99, min_payment: null });
  assert.deepEqual(terms('demo-student'), { interest_rate: 5.5, min_payment: 210 });
  assert.deepEqual(
    one(
      "SELECT interest_rate, min_payment, terms_source, next_payment_due FROM accounts WHERE account_id = 'demo-mortgage'",
    ),
    { interest_rate: 5.875, min_payment: 1650, terms_source: 'plaid', next_payment_due: nextMonthFirst },
  );
  assert.deepEqual(
    one(
      "SELECT source, escrow_balance, origination_principal, last_payment_date FROM mortgage_details WHERE account_id = 'demo-mortgage'",
    ),
    { source: 'plaid', escrow_balance: 2140.18, origination_principal: 255000, last_payment_date: thisMonthFirst },
  );
  const holdings = one("SELECT ROUND(SUM(institution_value), 2) AS v FROM holdings WHERE account_id = 'demo-invest'").v;
  assert.equal(
    stores.accounts.getAccountById('demo-invest').balance_current,
    holdings,
    'the balance is what the holdings are worth',
  );
  assert.equal(stores.accounts.getAccountById('demo-car').item_id, 'demo-manual');
  const home = stores.homeValues.getHomeValue('demo-home');
  assert.deepEqual(
    [
      home.address,
      home.auto_update,
      home.estimate_low,
      home.estimate_high,
      home.bedrooms,
      home.bathrooms,
      home.square_footage,
      home.comparables,
      home.estimated_at,
      JSON.parse(home.rentcast_facts).bedrooms,
    ],
    ['123 Main St, Denver, CO 80202', 1, 389000, 447000, 4, 2.5, 2400, 15, addDays(today, -12), 3],
  );
  assert.deepEqual(
    db
      .prepare("SELECT DISTINCT iso_currency_code FROM transactions WHERE transaction_id LIKE 'demo-%'")
      .all()
      .map((r) => r.iso_currency_code),
    ['USD'],
  );
  // Every demo connection is shown as synced, and none has an access token.
  assert.deepEqual(
    db
      .prepare('SELECT DISTINCT access_token_enc, last_synced_at IS NOT NULL AS synced FROM items')
      .all()
      .map((r) => ({ ...r })),
    [{ access_token_enc: '', synced: 1 }],
  );
});

test('seeding keeps what you set: budgets, the emergency fund, the Japan trip and your funds', () => {
  const db = openDatabase(':memory:');
  const demo = demoFor(db);
  db.prepare("UPDATE categories SET monthly_budget = 123 WHERE name = 'Groceries'").run();
  db.prepare('UPDATE goals SET saved_amount = 10 WHERE is_emergency_fund = 1').run();
  demo.seedDemoData();
  demo.seedDemoData();
  const budget = (name) => db.prepare('SELECT monthly_budget FROM categories WHERE name = ?').get(name).monthly_budget;
  assert.equal(budget('Groceries'), 123, 'a budget you set stays');
  assert.equal(budget('Dining Out'), 120, 'an empty one gets the demo budget');
  assert.equal(db.prepare('SELECT saved_amount FROM goals WHERE is_emergency_fund = 1').get().saved_amount, 10);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM goals WHERE name = 'Japan trip'").get().n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM funds WHERE name = 'Car'").get().n, 1, 'funds are added once');

  const fresh = openDatabase(':memory:');
  demoFor(fresh).seedDemoData();
  assert.equal(fresh.prepare('SELECT saved_amount FROM goals WHERE is_emergency_fund = 1').get().saved_amount, 2500);
});

test('seeding moves the two newest Target runs to Groceries by hand', () => {
  const db = openDatabase(':memory:');
  demoFor(db).seedDemoData();
  const targets = db
    .prepare("SELECT date, category_source FROM transactions WHERE merchant_name = 'Target' ORDER BY date DESC")
    .all();
  assert.ok(targets.length > 2);
  assert.deepEqual(
    targets.map((t) => t.category_source === 'user'),
    targets.map((_, i) => i < 2),
  );
  const groceries = db.prepare("SELECT id FROM categories WHERE name = 'Groceries'").get().id;
  assert.equal(
    db
      .prepare("SELECT COUNT(*) AS n FROM transactions WHERE category_source = 'user' AND category_id = ?")
      .get(groceries).n,
    2,
  );
});

test('demo mode never calls Plaid, even with real Plaid keys set', async () => {
  const config = loadConfig({ DEMO_MODE: 'true', PLAID_CLIENT_ID: 'real-id', PLAID_SECRET: 'real-secret' });
  assert.equal(config.plaidClientId, 'real-id');
  const plaid = createServerPlaidClient(config);
  await assert.rejects(plaid.sync.transactions('token', { count: 1 }), { code: 'PLAID_OFF' });
  await assert.rejects(plaid.link.removeItem('token'), { code: 'PLAID_OFF' });
});

test('demo connections seeded the old way (with a token) are never sent to Plaid once 0002 has run', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'demo-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'budget.db');
  const key = randomBytes(32);
  let db = openDatabase(path);
  demoFor(db).seedDemoData();
  // How seeding wrote them before: a made-up token, encrypted. Below, forget 0002 so
  // the next start runs it, as on a database from before this update.
  db.prepare("UPDATE items SET access_token_enc = ? WHERE kind != 'manual' AND item_id LIKE 'demo-%'").run(
    encrypt('demo', key),
  );
  db.prepare(
    "INSERT INTO items (item_id, access_token_enc, institution_name, kind) VALUES ('real', ?, 'Real', 'bank')",
  ).run(encrypt('real-token', key));
  assert.deepEqual(
    buildTestWiring(db)
      .stores.links.getSyncableLinks()
      .map((i) => i.item_id)
      .sort(),
    ['demo-bank', 'demo-brokerage', 'demo-lender', 'real'],
    'without 0002 the old demo rows would be synced',
  );
  // Later files run again after it, so undo what they did too (0003: the transaction details;
  // 0004: category rollover; 0005: the import columns; 0007: receipts' deleted_at;
  // 0008: the settings saved in the app; 0009 and 0010: SimpleFIN;
  // 0011: the people, whose empty tables it can rebuild as they are; 0012: when accounts were added;
  // 0013: money owed back; 0014: the categories you checked; 0015: whose accounts and alerts are;
  // 0016: who owes whom; 0017: private accounts).
  db.prepare('DELETE FROM schema_migrations WHERE version >= 2').run();
  dropViews(db);
  db.exec(`DROP TABLE paybacks;
    DROP TABLE skipped_accounts;
    ALTER TABLE accounts DROP COLUMN private_from;
    ALTER TABLE items DROP COLUMN new_accounts_private;
    ALTER TABLE transactions DROP COLUMN stays_shared;
    ALTER TABLE investment_transactions DROP COLUMN stays_shared;
    DROP TABLE shared_costs;
    DROP TABLE settle_ups;
    DROP TABLE usual_splits;
    ALTER TABLE accounts DROP COLUMN person_id;
    ALTER TABLE accounts DROP COLUMN added_by;
    ALTER TABLE items DROP COLUMN linked_by;
    ALTER TABLE alerts DROP COLUMN person_id;
    ALTER TABLE transaction_splits DROP COLUMN owed_by;
    ALTER TABLE transaction_splits DROP COLUMN owed_closed_on;
    DROP TABLE transaction_notes;
    ALTER TABLE transactions DROP COLUMN checked_category_id;
    ALTER TABLE transactions DROP COLUMN hidden;
    ALTER TABLE categories DROP COLUMN rollover_since;
    ALTER TABLE transactions DROP COLUMN import_source;
    ALTER TABLE accounts DROP COLUMN import_column_map;
    ALTER TABLE accounts DROP COLUMN added_at;
    ALTER TABLE receipts DROP COLUMN deleted_at;
    DROP TABLE app_config;
    DROP TABLE people;
    DROP TABLE simplefin_held_accounts;
    DROP TABLE simplefin_moved_transactions;
    DROP TABLE simplefin_pending_pairs;
    DROP TABLE simplefin_links;
    DROP TABLE simplefin_accounts;
    ALTER TABLE items DROP COLUMN provider;
    ALTER TABLE accounts DROP COLUMN institution_name;`);
  db.close();

  db = openDatabase(path);
  const { links } = buildTestWiring(db).stores;
  assert.equal(links.getLinkById('demo-bank').access_token_enc, '');
  assert.notEqual(links.getLinkById('real').access_token_enc, '', 'a real connection keeps its token');
  // Record the access token of every call that reaches Plaid.
  const tokens = [];
  const seen = (answer) => async (token) => {
    tokens.push(token);
    return answer;
  };
  const plaid = fakePlaid({
    sync: {
      transactions: seen({ added: [], modified: [], removed: [], next_cursor: 'c', has_more: false }),
      balances: seen([]),
      liabilities: seen({ accounts: [], liabilities: {} }),
    },
    link: { removeItem: seen(undefined) },
  });
  const { services } = buildTestWiring(db, { plaid, config: { encryptionKey: key } });
  await services.syncService.syncAllConnections('auto');
  const removed = await services.linkService.removeConnection('demo-bank', OWNER_ID);
  assert.equal(removed.plaid_notified, false);
  assert.ok(tokens.length > 0, 'the real connection was synced');
  assert.deepEqual([...new Set(tokens)], ['real-token'], 'only the real connection reached Plaid');
  assert.deepEqual(plaid.calls, []);
  db.close();
});
