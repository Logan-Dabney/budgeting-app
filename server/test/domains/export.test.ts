// Taking your data out (issue #137): transactions as CSV, everything as JSON, never a secret.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring, OWNER_ID } from '../wiring.ts';
import { EXPORT_FORMAT, EXPORT_FORMAT_VERSION } from '../../src/config/constants.ts';

// Values that must never leave the server, planted in every secret column.
const TOKEN = 'access-sandbox-SECRET-TOKEN';
const SECRET = 'SECRET-VALUE';

// Every column that holds a secret. The export fails this test if any shows up, by name or value.
const SECRET_COLUMNS = [
  'access_token_enc', // items: the bank's key to your account
  'cursor', // items: Plaid's sync position
  'public_key', // passkeys
  'token_hash', // sessions
  'passcode_mark', // sessions
  'passcode_hash', // people
  'endpoint', // push_subscriptions
  'subscription', // push_subscriptions
  'data', // receipts: the photo
];

// Tables that are never exported, with why. Every other table must be in the export, so a new
// table can't be left out (or let in) without someone deciding.
const NEVER_EXPORTED = [
  'settings', // only the chosen keys, under "settings" (never the push keys)
  'people', // who may sign in, and their passcode hashes
  'passkeys', // Face ID keys
  'app_config', // keys and service settings saved in the app
  'sessions', // sign-ins
  'push_subscriptions', // this phone's push address
  'alerts', // notifications the app made, not your data
  'rentcast_usage', // the monthly lookup counter
  'skipped_accounts', // which accounts a sync leaves out
  'simplefin_links', // the count of requests to SimpleFIN
  'simplefin_accounts', // SimpleFIN's own ids and how far each sync got
  'simplefin_pending_pairs', // which pending charge became which posted one
  'simplefin_held_accounts', // accounts waiting for "is this the same one?"
  'simplefin_moved_transactions', // SimpleFIN's new ids for transactions already here
  'schema_migrations', // the database's own record
];

// Every exported column. A new column in an exported table fails this test until it is added
// here, so nobody sends a new key or token out by accident: add it only if it's yours to take.
const EXPORTED_COLUMNS: Record<string, string[]> = {
  items: [
    'item_id',
    'institution_id',
    'institution_name',
    'kind',
    'provider',
    'last_synced_at',
    'last_error',
    'created_at',
    'linked_by', // the id only: who the people are stays here
    'new_accounts_private',
  ],
  receipts: ['id', 'transaction_id', 'mime', 'bytes', 'created_at'],
  accounts: [
    'account_id',
    'item_id',
    'name',
    'official_name',
    'mask',
    'type',
    'subtype',
    'balance_current',
    'balance_available',
    'balance_limit',
    'iso_currency_code',
    'updated_at',
    'interest_rate',
    'min_payment',
    'note',
    'next_payment_due',
    'terms_source',
    'import_column_map',
    'institution_name',
    'added_at',
    'person_id',
    'added_by',
    'private_from',
  ],
  transactions: [
    'transaction_id',
    'account_id',
    'date',
    'authorized_date',
    'name',
    'merchant_name',
    'amount',
    'iso_currency_code',
    'pending',
    'plaid_category_primary',
    'plaid_category_detailed',
    'plaid_category_confidence',
    'category_id',
    'category_source',
    'updated_at',
    'fund_id',
    'fund_source',
    'hidden',
    'import_source',
    'checked_category_id',
    'stays_shared',
  ],
  transaction_splits: [
    'id',
    'transaction_id',
    'category_id',
    'amount',
    'note',
    'tax_tag',
    'sort_order',
    'fund_id',
    'owed_by',
    'owed_closed_on',
  ],
  paybacks: ['id', 'split_id', 'transaction_id', 'amount', 'paid_on'],
  shared_costs: [
    'id',
    'transaction_id',
    'name',
    'date',
    'paid_by', // the id only, like owed_by
    'owed_by',
    'percent',
    'fixed_amount',
    'amount',
    'created_at',
  ],
  settle_ups: ['id', 'from_id', 'to_id', 'amount', 'paid_on', 'created_at'],
  usual_splits: ['first_id', 'second_id', 'second_percent'],
  transaction_notes: ['transaction_id', 'note', 'display_name', 'updated_at'],
  tax_tags: ['transaction_id', 'tag', 'updated_at'],
  categories: ['id', 'name', 'kind', 'monthly_budget', 'sort_order', 'rollover_since'],
  rules: ['id', 'pattern', 'category_id', 'created_at', 'starts_on', 'min_amount', 'max_amount', 'fund_id'],
  month_budgets: ['month', 'category_id', 'amount'],
  allocations: ['id', 'month', 'type', 'target_id', 'label', 'amount', 'applied_at'],
  goals: ['id', 'name', 'target_amount', 'saved_amount', 'target_date', 'is_emergency_fund', 'created_at'],
  funds: [
    'id',
    'parent_id',
    'name',
    'emoji',
    'target_amount',
    'due_date',
    'repeat_months',
    'monthly_amount',
    'starting_balance',
    'sort_order',
    'created_at',
  ],
  fund_contributions: ['id', 'fund_id', 'date', 'amount', 'note', 'allocation_id', 'created_at'],
  net_worth_snapshots: ['date', 'cash', 'investments', 'other_assets', 'liabilities', 'net_worth'],
  holdings: [
    'account_id',
    'security_id',
    'ticker',
    'name',
    'security_type',
    'quantity',
    'institution_price',
    'institution_value',
    'cost_basis',
    'iso_currency_code',
    'updated_at',
  ],
  investment_transactions: [
    'investment_transaction_id',
    'account_id',
    'security_id',
    'ticker',
    'date',
    'name',
    'type',
    'subtype',
    'quantity',
    'price',
    'amount',
    'fees',
    'iso_currency_code',
    'updated_at',
    'stays_shared',
  ],
  mortgage_details: [
    'account_id',
    'source',
    'rate_type',
    'loan_type',
    'escrow_balance',
    'escrow_monthly',
    'payment_match',
    'maturity_date',
    'origination_date',
    'origination_principal',
    'ytd_interest_paid',
    'ytd_principal_paid',
    'last_payment_amount',
    'last_payment_date',
    'past_due_amount',
    'has_pmi',
    'anchor_balance',
    'anchor_date',
    'updated_at',
  ],
  mortgage_plans: ['account_id', 'extra_monthly', 'extra_annual', 'annual_month', 'one_time', 'updated_at'],
  home_values: [
    'account_id',
    'address',
    'property_type',
    'auto_update',
    'mortgage_account_id',
    'estimate_low',
    'estimate_high',
    'estimated_at',
    'last_attempt_at',
    'last_error',
    'bedrooms',
    'bathrooms',
    'square_footage',
    'rentcast_facts',
    'comparables',
  ],
};

function setUp(options: { now?: () => Date } = {}) {
  const db = openDatabase(':memory:');
  db.exec(`INSERT INTO items (item_id, access_token_enc, cursor, institution_name) VALUES ('i', '${TOKEN}', '${SECRET}', 'Big Bank');
    INSERT INTO accounts (account_id, item_id, name, type) VALUES ('a', 'i', 'Checking', 'depository');
    INSERT INTO people (name, role, passcode_hash) VALUES ('Sam', 'member', '${SECRET}');
    INSERT INTO passkeys (id, person_id, public_key, name) VALUES ('pk', 1, '${SECRET}', 'iPhone');
    INSERT INTO sessions (token_hash, person_id, passkey_id, created_at, last_used_at, passcode_mark) VALUES ('${SECRET}', 1, 'pk', 1, 1, '${SECRET}');
    INSERT INTO push_subscriptions (endpoint, person_id, subscription) VALUES ('https://push.example/${SECRET}', 1, '{"k":"${SECRET}"}');
    INSERT INTO funds (id, name) VALUES (1, 'Vacation');
    INSERT INTO settings (key, value) VALUES ('vapid', '{"privateKey":"${SECRET}"}'), ('largeChargeAmount', '250'),
      ('tax_filing_status', '"single"'), ('retirementPlan', '{"age":60}');
    INSERT INTO app_config (key, value) VALUES ('PLAID_SECRET', '${SECRET}');`);
  const cat = (name: string) => (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number }).id;
  const add =
    db.prepare(`INSERT INTO transactions (transaction_id, account_id, date, name, merchant_name, amount, pending, hidden, category_id, fund_id)
    VALUES (?, 'a', ?, ?, ?, ?, ?, ?, ?, ?)`);
  add.run('pay', '2026-11-01', 'ACME PAYROLL', null, -3000, 0, 0, null, null);
  add.run('target', '2026-11-05', 'TARGET 123', 'Target', 90, 0, 0, cat('Shopping'), null);
  add.run('flight', '2026-11-20', 'DELTA AIR', 'Delta', 400, 1, 0, cat('Travel'), 1);
  add.run('dup', '2026-11-21', 'DELTA AIR', 'Delta', 400, 0, 1, cat('Travel'), null);
  add.run('old', '2026-10-01', '=HYPERLINK("x")', null, 5, 0, 0, null, null);
  db.exec(`INSERT INTO transaction_splits (transaction_id, category_id, amount, note, tax_tag, sort_order) VALUES
      ('target', ${cat('Groceries')}, 60, 'food', NULL, 0), ('target', ${cat('Shopping')}, 30, NULL, 'charity', 1);
    INSERT INTO transaction_notes (transaction_id, note, display_name) VALUES ('flight', 'Mom, visit', 'Flight home');
    INSERT INTO tax_tags (transaction_id, tag) VALUES ('target', 'medical');
    INSERT INTO receipts (transaction_id, mime, bytes, data) VALUES ('target', 'image/jpeg', 3, X'${Buffer.from(SECRET).toString('hex')}');
    INSERT INTO receipts (transaction_id, mime, bytes, data, deleted_at) VALUES ('target', 'image/png', 4, X'00', '2026-12-01 10:00:00');`);
  return { db, ...buildTestWiring(db, options) };
}

// A CSV with no quoted line breaks, split into cells (enough for these rows).
const parseCsv = (csv: string): string[][] =>
  csv
    .trimEnd()
    .split('\r\n')
    .map((line) =>
      line
        .match(/("([^"]|"")*"|[^,]*)(,|$)/g)!
        .slice(0, -1)
        .map((c) =>
          c
            .replace(/,$/, '')
            .replace(/^"(.*)"$/, '$1')
            .replace(/""/g, '"'),
        ),
    );

test('transactions CSV: header, sign as stored, split parts as their own rows, hidden kept', () => {
  const { services } = setUp();
  const rows = parseCsv(services.exportService.getTransactionsCsv({ from: '2026-11-01', to: '2026-11-30' }, OWNER_ID));
  const header = rows[0]!;
  assert.deepEqual(header, [
    'Date',
    'Account',
    'Name',
    'Your name',
    'Merchant',
    'Amount (money out is positive)',
    'Category',
    'Fund',
    'Split part',
    'Transaction total',
    'Owed by',
    'Split note',
    'Tax tag',
    'Pending',
    'Hidden',
    'Note',
    'Transaction ID',
  ]);
  const byCol = rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
  assert.deepEqual(
    byCol.map((r) => [r['Transaction ID'], r['Amount (money out is positive)'], r['Split part']]),
    [
      ['pay', '-3000', ''], // money in is negative, as stored
      ['target', '60', '1 of 2'],
      ['target', '30', '2 of 2'],
      ['flight', '400', ''],
      ['dup', '400', ''],
    ],
  );
  const [pay, food, shopping, flight, dup] = byCol;
  assert.equal(pay!.Account, 'Checking');
  // A split part takes its own category, its note, and the transaction's tax tag unless it has one.
  assert.deepEqual(
    [food!.Category, food!['Split note'], food!['Tax tag'], food!['Transaction total']],
    ['Groceries', 'food', 'medical', '90'],
  );
  assert.deepEqual([shopping!.Category, shopping!['Tax tag']], ['Shopping', 'charity']);
  assert.deepEqual(
    [flight!['Your name'], flight!.Merchant, flight!.Fund, flight!.Note, flight!.Pending, flight!.Hidden],
    ['Flight home', 'Delta', 'Vacation', 'Mom, visit', 'yes', ''],
  );
  assert.equal(dup!.Hidden, 'yes');
});

test('transactions CSV: no dates means everything, and formulas are defused', () => {
  const { services } = setUp();
  const csv = services.exportService.getTransactionsCsv({ from: null, to: null }, OWNER_ID);
  assert.equal(parseCsv(csv).length, 1 + 6);
  assert.match(csv, /2026-10-01,Checking,"'=HYPERLINK\(""x""\)"/);
  assert.equal(
    parseCsv(services.exportService.getTransactionsCsv({ from: '2026-11-21', to: null }, OWNER_ID)).length,
    2,
  );
});

test('full export: every table but the secret ones, and no secret column or value anywhere', () => {
  const now = new Date('2026-12-09T12:00:00Z');
  const { db, services } = setUp({ now: () => now });
  const data = services.exportService.getFullExport(OWNER_ID);
  assert.equal(data.format, EXPORT_FORMAT);
  assert.equal(data.version, EXPORT_FORMAT_VERSION);
  assert.equal(data.exported_at, now.toISOString());
  assert.match(data.app_version, /^\d+\.\d+\.\d+/);

  const tables = (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as {
      name: string;
    }[]
  ).map((t) => t.name);
  assert.deepEqual(
    Object.keys(data.tables).sort(),
    tables.filter((t) => !NEVER_EXPORTED.includes(t)).sort(),
    'each table is exported or listed in NEVER_EXPORTED',
  );

  // A table with no rows here is copied whole, so its columns are the table's.
  const columnsOf = (table: string, rows: Record<string, unknown>[]) =>
    rows.length
      ? Object.keys(rows[0]!)
      : (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  for (const [table, rows] of Object.entries(data.tables)) {
    assert.deepEqual(
      columnsOf(table, rows),
      EXPORTED_COLUMNS[table],
      `${table}: columns changed; list them in EXPORTED_COLUMNS`,
    );
  }

  const json = JSON.stringify(data);
  for (const column of SECRET_COLUMNS) {
    for (const [table, rows] of Object.entries(data.tables)) {
      for (const row of rows) assert.ok(!(column in row), `${table}.${column} is in the export`);
    }
  }
  assert.ok(!json.includes(TOKEN), 'an access token is in the export');
  assert.ok(!json.includes(SECRET), 'a secret value is in the export');
  assert.ok(!json.includes('vapid'));

  // What is there: your settings, parsed, and the rows.
  assert.deepEqual(data.settings, { largeChargeAmount: 250, retirementPlan: { age: 60 }, tax_filing_status: 'single' });
  assert.deepEqual(
    data.tables.items!.map((row) => ({ ...row })),
    [
      {
        item_id: 'i',
        institution_id: null,
        institution_name: 'Big Bank',
        kind: 'bank',
        provider: 'plaid',
        last_synced_at: null,
        last_error: null,
        created_at: data.tables.items![0]!.created_at,
        linked_by: null,
        new_accounts_private: 0,
      },
    ],
  );
  assert.equal(data.tables.transactions!.length, 5);
  assert.equal(data.tables.transaction_splits!.length, 2);
  // A deleted photo (waiting out its Undo) is left out.
  assert.deepEqual(
    data.tables.receipts!.map((r) => r.mime),
    ['image/jpeg'],
  );
  assert.deepEqual(Object.keys(data.tables.receipts![0]!).sort(), [
    'bytes',
    'created_at',
    'id',
    'mime',
    'transaction_id',
  ]);
});

const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox', timezone: 'UTC' };

async function start(t: TestContext) {
  const { db } = setUp();
  const now = () => new Date('2026-12-09T12:00:00Z');
  const app = createApp({ ...buildTestWiring(db, { config, now }), getConfig: () => config });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  return (path: string, auth = true) =>
    fetch(base + path, { headers: auth ? { Authorization: 'Passcode test-pass' } : {} });
}

test('export routes: files with names, bad dates refused, signed in only', async (t) => {
  const call = await start(t);

  let res = await call('/export/transactions.csv?from=2026-11-01&to=2026-11-30');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type')!, /text\/csv/);
  assert.match(res.headers.get('content-disposition')!, /filename="transactions-2026-11-01-to-2026-11-30\.csv"/);
  assert.match(await res.text(), /^Date,Account/);

  res = await call('/export/transactions.csv');
  assert.match(res.headers.get('content-disposition')!, /transactions-start-to-2026-12-09\.csv/);

  for (const query of ['from=2026-02-30', 'to=yesterday', 'from=2026-12-01&to=2026-11-01']) {
    assert.equal((await call(`/export/transactions.csv?${query}`)).status, 400, query);
  }

  res = await call('/export/all.json');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type')!, /application\/json/);
  assert.match(res.headers.get('content-disposition')!, /budget-export-2026-12-09\.json/);
  const body = (await res.json()) as { format: string; tables: Record<string, unknown[]> };
  assert.equal(body.format, EXPORT_FORMAT);
  assert.equal(body.tables.transactions!.length, 5);

  assert.equal((await call('/export/all.json', false)).status, 401);
  assert.equal((await call('/export/transactions.csv', false)).status, 401);
});
