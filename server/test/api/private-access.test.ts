// Private accounts (issue #131): what the other person is told is exactly what they would be told if the
// private accounts weren't there, in every list, by every id and in every shared number.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { createApp } from '../../src/app.ts';
import { GUARDED_PARAMS } from '../../src/api/middleware/access.ts';
import { PRIVATE_FROM_START } from '../../src/config/constants.ts';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring, OWNER_ID } from '../wiring.ts';

const SAM = 2;
const now = () => new Date(Date.UTC(2026, 11, 22, 18));
const config = { appPasscode: 'the-owner-passcode', encryptionKey: Buffer.alloc(32, 7), plaidEnv: 'sandbox' as const };

type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle: { stack?: Layer[] } };
const getRoutes = (stack: Layer[]): string[] =>
  stack.flatMap(({ route, handle }) => {
    if (handle.stack && !route) return getRoutes(handle.stack);
    if (!route || typeof route.path !== 'string') return [];
    return Object.keys(route.methods).map((m) => `${m.toUpperCase()} ${route.path.replace(/^\/api/, '')}`);
  });

/** So that every shared number has something to count: tax tags, a split, pending charges, rollover. */
const addWhatDemoDataLacks = (db: DatabaseSync) =>
  db.exec(`INSERT INTO tax_tags (transaction_id, tag)
      SELECT transaction_id, 'charity' FROM transactions WHERE amount > 0 ORDER BY date DESC LIMIT 3;
    INSERT INTO transaction_splits (transaction_id, category_id, amount, tax_tag)
      SELECT transaction_id, category_id, amount, 'charity' FROM transactions WHERE amount > 0 ORDER BY date LIMIT 1;
    UPDATE transactions SET pending = 1 WHERE date = (SELECT MAX(date) FROM transactions WHERE amount > 0);
    UPDATE categories SET rollover_since = '2026-09' WHERE kind = 'expense';`);

async function start(t: TestContext, fill: (db: DatabaseSync) => void = () => {}) {
  const db = openDatabase(':memory:');
  const wiring = buildTestWiring(db, { config, now });
  wiring.services.demoService.seedDemoData();
  db.exec(
    "UPDATE people SET name = 'Alex'; INSERT INTO people (name, role, passcode_hash) VALUES ('Sam', 'member', 'x')",
  );
  addWhatDemoDataLacks(db);
  fill(db);
  const app = createApp({ ...wiring, getConfig: () => config });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const session = (id: number) => `Session ${wiring.services.passkeyService.createPasscodeSession(id).token}`;
  const sessions: Record<number, string> = { [OWNER_ID]: session(OWNER_ID), [SAM]: session(SAM) };
  const callAs = async (person: number, method: string, path: string, body?: unknown) => {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: {
        Authorization: sessions[person],
        'Content-Type': raw ? 'image/jpeg' : 'application/json',
        Origin: 'http://localhost',
      },
      body: body === undefined ? undefined : raw ? new Uint8Array(body) : JSON.stringify(body),
    });
    return `${res.status} ${await res.text()}`;
  };
  const routes = getRoutes((app as unknown as { router: { stack: Layer[] } }).router.stack);
  return { ...wiring, db, callAs, routes };
}

const columnsOf = (db: DatabaseSync, table: string) =>
  db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((c) => String(c.name));

/** Every row of `table` once more, with `changed` columns written as SQL. */
function copyRows(db: DatabaseSync, table: string, changed: Record<string, string>, where = '1') {
  const columns = columnsOf(db, table);
  db.exec(`INSERT INTO ${table} (${columns.join(', ')})
    SELECT ${columns.map((c) => changed[c] ?? c).join(', ')} FROM ${table} WHERE ${where}`);
}

// Sam's bank, with a private copy of every account and all that belongs to it. The amounts and half the
// names differ, so any number, bill, rule or suggestion that counts one of them comes out different.
const PRIVATE_MARK = 'Qzx';
function addPrivateAccounts(db: DatabaseSync) {
  db.exec(`INSERT INTO items (item_id, access_token_enc, institution_name, kind, linked_by, new_accounts_private, last_error)
    VALUES ('p-bank', '', '${PRIVATE_MARK} bank', 'bank', ${SAM}, 1, '${PRIVATE_MARK} error')`);
  const id = (column: string) => ({ [column]: `'p-' || ${column}` });
  const ofAccount = id('account_id');
  const ofTransaction = id('transaction_id');
  const name = `CASE WHEN rowid % 2 THEN name ELSE '${PRIVATE_MARK} ' || name END`;
  copyRows(db, 'accounts', {
    ...ofAccount,
    item_id: `CASE item_id WHEN 'demo-manual' THEN item_id ELSE 'p-bank' END`,
    name: `'${PRIVATE_MARK} ' || name`,
    balance_current: 'balance_current * 1.7',
    private_from: "'0001-01-01'",
    added_by: String(SAM),
    person_id: String(SAM),
  });
  copyRows(db, 'transactions', {
    ...ofTransaction,
    ...ofAccount,
    date: "MIN(date(date, '+1 day'), '2026-12-22')",
    name,
    merchant_name: `CASE WHEN rowid % 2 THEN merchant_name ELSE '${PRIVATE_MARK} ' || merchant_name END`,
    amount: 'amount * 1.7',
    category_id: 'CASE WHEN rowid % 3 THEN category_id ELSE (SELECT MAX(id) FROM categories) END',
    checked_category_id: 'NULL',
  });
  copyRows(db, 'holdings', { ...ofAccount, institution_value: 'institution_value * 1.7' });
  copyRows(db, 'investment_transactions', { ...id('investment_transaction_id'), ...ofAccount, amount: 'amount * 1.7' });
  copyRows(db, 'mortgage_details', ofAccount);
  copyRows(db, 'mortgage_plans', ofAccount);
  copyRows(db, 'home_values', { ...ofAccount, mortgage_account_id: "'p-' || mortgage_account_id" });
  copyRows(db, 'tax_tags', ofTransaction);
  copyRows(db, 'transaction_notes', ofTransaction);
  copyRows(db, 'transaction_splits', { id: 'id + 100000', ...ofTransaction, amount: 'amount * 1.7' });
  db.exec(`INSERT INTO transaction_splits (id, transaction_id, category_id, amount, owed_by)
      SELECT 200000 + rowid, transaction_id, category_id, amount, '${PRIVATE_MARK} Pat' FROM transactions
      WHERE account_id LIKE 'p-%' AND amount > 0 AND pending = 0 AND category_id IS NOT NULL
        AND transaction_id NOT IN (SELECT transaction_id FROM transaction_splits) ORDER BY date DESC LIMIT 5;
    INSERT INTO paybacks (id, split_id, transaction_id, amount, paid_on)
      SELECT 100000, MIN(id), NULL, 1.5, '2026-12-20' FROM transaction_splits WHERE id >= 200000;
    INSERT INTO receipts (id, transaction_id, mime, bytes, data)
      SELECT 100000, MIN(transaction_id), 'image/jpeg', 3, x'ffd8ff' FROM transactions WHERE account_id LIKE 'p-%';`);
}

const ROUTES_WITH_QUERIES: Record<string, string[]> = {
  'GET /reports/:month': ['/reports/2026-11', '/reports/2026-12'],
  'GET /months/:month/suggestions': ['/months/2026-11/suggestions', '/months/2026-12/suggestions'],
  'GET /year-review/:year': ['/year-review/2026'],
  'GET /taxes/:year/export.csv': ['/taxes/2026/export.csv'],
  'GET /taxes': ['/taxes?year=2026'],
  'GET /summary': ['/summary?month=2026-12', '/summary?month=2026-10'],
  'GET /transactions': [
    '/transactions?limit=500',
    '/transactions?limit=500&offset=100',
    '/transactions?q=a',
    '/transactions?to_check=true',
    '/transactions?month=2026-11',
    `/transactions?q=${PRIVATE_MARK}`,
    '/transactions?account_id=p-demo-checking',
    `/transactions?person_id=${SAM}`,
  ],
  'GET /rules/preview': ['/rules/preview?pattern=a&category_id=1', '/rules/preview?pattern=e&category_id=2'],
  'GET /mortgage-payoff': ['/mortgage-payoff', '/mortgage-payoff?account_id=p-demo-mortgage&extra_monthly=100'],
  'GET /funds/:id/activity': ['/funds/1/activity', '/funds/2/activity'],
  'GET /shared/:personId': [`/shared/${SAM}`, `/shared/${OWNER_ID}`],
  'GET /investments/history': ['/investments/history?days=3650'],
  'GET /net-worth': ['/net-worth', '/net-worth?days=3650'],
  'GET /trends': ['/trends', '/trends?months=12'],
  'GET /debt-plan': ['/debt-plan', '/debt-plan?extra=300&strategy=snowball'],
};
// Answers with a time or a key made on the spot, or about the server rather than the money.
const NOT_COMPARED = ['GET /backup', 'GET /config', 'GET /health', 'GET /problems', 'GET /push/key'];
// By an id of something that belongs to an account: the test after this one.
const BY_ID = [
  'GET /receipts/:receiptId',
  ...['paybacks', 'receipts', 'rule'].map((x) => `GET /transactions/:transactionId/${x}`),
];
// What is Sam's own to see in full.
const OWN_LISTS = /^\/(accounts|items|manual-accounts|transactions|first-month|export|imports)/;

const withoutTimes = (answer: string) =>
  answer.replace(/"(exported_at|created_at|updated_at|last_used_at|last_synced_at)":"[^"]*"/g, '');

// Private since they came in, or since this month: then the numbers say that an account went private, and that is all.
for (const since of [PRIVATE_FROM_START, '2026-12-05']) {
  test(`every GET answer is the same as without the private accounts (since ${since})`, async (t) => {
    const makePrivate = (db: DatabaseSync) => {
      addPrivateAccounts(db);
      db.prepare('UPDATE accounts SET private_from = ? WHERE private_from IS NOT NULL').run(since);
    };
    const withoutWentPrivate = (answer: string) =>
      since === PRIVATE_FROM_START
        ? answer
        : answer.replace(/"went_private":\[[^\]]*\]/g, '').replace(/"market_change":[^,}]*/g, '');
    const [without, withPrivate] = [await start(t), await start(t, makePrivate)];
    assert.ok(
      Number(withPrivate.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE account_id LIKE 'p-%'").get()!.n) >
        100,
    );
    for (const { callAs } of [without, withPrivate])
      assert.match(await callAs(OWNER_ID, 'POST', '/alerts/check', {}), /^200/);
    const paths = without.routes
      .filter((route) => route.startsWith('GET ') && ![...NOT_COMPARED, ...BY_ID].includes(route))
      .flatMap((route) => ROUTES_WITH_QUERIES[route] ?? [route.slice(4)]);
    assert.ok(paths.length > 50);
    const different: string[] = [];
    for (const path of paths) {
      assert.ok(!path.includes(':'), `say in ROUTES_WITH_QUERIES what to ask for ${path}`);
      for (const person of [OWNER_ID, SAM]) {
        if (person === SAM && OWN_LISTS.test(path)) continue;
        const [expected, actual] = [
          await without.callAs(person, 'GET', path),
          await withPrivate.callAs(person, 'GET', path),
        ];
        assert.match(actual, /^(200|404|400|403) /, path);
        if (withoutWentPrivate(withoutTimes(actual)) !== withoutWentPrivate(withoutTimes(expected)))
          different.push(`${person === SAM ? 'Sam' : 'Alex'} ${path}`);
        else if (person === OWNER_ID && !path.includes(PRIVATE_MARK)) assert.ok(!actual.includes(PRIVATE_MARK), path);
      }
    }
    assert.deepEqual(different, []);
    // And they are there, for Sam.
    assert.ok((await withPrivate.callAs(SAM, 'GET', '/accounts')).includes(`${PRIVATE_MARK} `));
    assert.ok((await withPrivate.callAs(SAM, 'GET', `/transactions?q=${PRIVATE_MARK}`)).includes('p-'));
  });
}

// ---- By id ------------------------------------------------------------------------------

/** Each table's name and a hash of its rows, to see that a refused change changed nothing. */
const getTables = (db: DatabaseSync) =>
  db
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT IN ('sessions', 'sqlite_sequence')")
    .all()
    .map(({ name }) => {
      const rows = JSON.stringify(db.prepare(`SELECT * FROM "${String(name)}"`).all());
      return `${String(name)} ${createHash('sha256').update(rows).digest('hex')}`;
    });

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);

type ById = { private: Record<string, string>; body?: unknown; owner?: boolean };
/** Each route with an id of an account's: a private one's id, and a body it accepts. */
const getRoutesById = (db: DatabaseSync): Record<string, ById> => {
  const get = (sql: string) => String(Object.values(db.prepare(sql).get() as object)[0]);
  const charge =
    get(`SELECT transaction_id FROM transactions WHERE account_id = 'p-demo-checking' AND amount > 0 AND pending = 0
    AND category_id IN (SELECT id FROM categories WHERE kind = 'expense')
    AND transaction_id NOT IN (SELECT transaction_id FROM transaction_splits) ORDER BY date DESC`);
  const amount = Number(get(`SELECT amount FROM transactions WHERE transaction_id = '${charge}'`));
  const splitId = get('SELECT MAX(id) FROM transaction_splits');
  const splitOf = get(
    'SELECT transaction_id FROM transaction_splits WHERE id = (SELECT MAX(id) FROM transaction_splits)',
  );
  const oneCharge = { transactionId: charge };
  return {
    'PUT /accounts/:accountId/person': { private: { accountId: 'p-demo-student' }, body: { person_id: SAM } },
    'PUT /accounts/:accountId/private': { private: { accountId: 'p-demo-student' }, body: { private: false } },
    'PUT /accounts/:accountId/debt': {
      private: { accountId: 'p-demo-student' },
      body: { interest_rate: 3, min_payment: 10 },
    },
    'PUT /accounts/:accountId/kind': { private: { accountId: 'p-demo-student' }, body: { kind: 'loan' } },
    'PUT /mortgages/:accountId/plan': { private: { accountId: 'p-demo-mortgage' }, body: { extra_monthly: 5 } },
    'PUT /manual-accounts/:accountId': {
      private: { accountId: 'p-demo-cash' },
      body: { name: 'New name', kind: 'cash', balance: 5 },
    },
    'DELETE /manual-accounts/:accountId': { private: { accountId: 'p-demo-cash' } },
    'DELETE /simplefin/accounts/:accountId': { private: { accountId: 'p-demo-student' } },
    'POST /homes/:accountId/refresh': { private: { accountId: 'p-demo-home' }, body: {} },
    'DELETE /items/:itemId': { private: { itemId: 'p-bank' } },
    'GET /transactions/:transactionId/paybacks': { private: { transactionId: splitOf } },
    'GET /transactions/:transactionId/receipts': {
      private: { transactionId: get('SELECT transaction_id FROM receipts WHERE id = 100000') },
    },
    'GET /transactions/:transactionId/rule': { private: oneCharge },
    'GET /receipts/:receiptId': { private: { receiptId: '100000' } },
    'DELETE /receipts/:receiptId': { private: { receiptId: '100000' } },
    'POST /receipts/:receiptId/restore': { private: { receiptId: '100000' }, body: {} },
    'PATCH /transactions/:transactionId': { private: oneCharge, body: { category_id: 1 } },
    'PATCH /transactions/:transactionId/details': { private: oneCharge, body: { note: 'Mine' } },
    'PUT /transactions/:transactionId/fund': { private: oneCharge, body: { fund_id: 1 } },
    'PUT /transactions/:transactionId/tax': { private: oneCharge, body: { tag: 'charity' } },
    'PUT /transactions/:transactionId/share': { private: oneCharge, body: { person_id: OWNER_ID, percent: 50 } },
    'PUT /transactions/:transactionId/splits': {
      private: oneCharge,
      body: {
        splits: [
          { category_id: 1, amount: amount - 1 },
          { category_id: 2, amount: 1 },
        ],
      },
    },
    'PUT /transactions/:transactionId/splits/:splitId/tax': {
      private: { transactionId: splitOf, splitId },
      body: { tag: 'charity' },
    },
    'POST /transactions/:transactionId/receipts': { private: oneCharge, body: JPEG },
    'POST /owed/:splitId/paybacks': { private: { splitId }, body: { cash: true, amount: 0.5 } },
    'PUT /owed/:splitId/closed': { private: { splitId }, body: { closed: true } },
    'DELETE /paybacks/:paybackId': { private: { paybackId: '100000' } },
  };
};

const fillPath = (path: string, ids: Record<string, string>) => path.replace(/:(\w+)/g, (_, param) => ids[param]);

test('a private id is answered as one that nothing has, and changes nothing', async (t) => {
  const { db, callAs, routes } = await start(t, addPrivateAccounts);
  const byId = getRoutesById(db);
  assert.deepEqual(
    Object.keys(byId).toSorted(),
    routes.filter((route) => Object.keys(GUARDED_PARAMS).some((param) => route.includes(`:${param}`))).toSorted(),
    'say in getRoutesById what to send to a new route',
  );
  const before = getTables(db);
  for (const [route, { private: ids, body }] of Object.entries(byId)) {
    const [method, path] = route.split(' ');
    const unknown = Object.fromEntries(Object.keys(ids).map((param) => [param, '987654']));
    const [actual, expected] = [
      await callAs(OWNER_ID, method, fillPath(path, ids), body),
      await callAs(OWNER_ID, method, fillPath(path, unknown), body),
    ];
    assert.equal(actual, expected, route);
    assert.deepEqual(getTables(db), before, `${route} changed something`);
  }
});

test('the same ids work for whose they are', async (t) => {
  const OWNER_ONLY = ['DELETE /simplefin/accounts/:accountId'];
  // Refused for another reason than whose it is: no home lookups, not a SimpleFIN account, not a deleted photo.
  const OTHERWISE_REFUSED = [
    'POST /homes/:accountId/refresh',
    'PUT /accounts/:accountId/kind',
    'POST /receipts/:receiptId/restore',
  ];
  const { db } = await start(t, addPrivateAccounts);
  for (const [route, { private: ids, body }] of Object.entries(getRoutesById(db))) {
    if ([...OWNER_ONLY, ...OTHERWISE_REFUSED].includes(route)) continue;
    const { callAs } = await start(t, addPrivateAccounts);
    const [method, path] = route.split(' ');
    const answer = await callAs(SAM, method, fillPath(path, ids), body);
    assert.match(answer, /^20[01] /, `${route}: ${answer.slice(0, 200)}`);
  }
});

test('lists of ids in a body: a private one is as unknown as any', async (t) => {
  const { db, callAs, services } = await start(t, addPrivateAccounts);
  services.ruleService.categorizeAllTransactions(); // a restore does this for every transaction
  const id = String(
    db.prepare("SELECT transaction_id FROM transactions WHERE account_id = 'p-demo-checking' LIMIT 1").get()!
      .transaction_id,
  );
  const splitId = Number(
    db
      .prepare(
        "SELECT s.id FROM transaction_splits s JOIN transactions t USING (transaction_id) WHERE owed_by IS NOT NULL AND account_id LIKE 'p-%'",
      )
      .get()!.id,
  );
  const before = getTables(db);
  const asks: [string, string, (id: string) => unknown][] = [
    ['PATCH', '/transactions', (x) => ({ ids: [x], category_id: 1 })],
    ['PATCH', '/transactions', (x) => ({ ids: [x], hidden: true })],
    ['PUT', '/transactions/checked', (x) => ({ transactions: [{ transaction_id: x, category_id: 1 }], checked: true })],
    [
      'POST',
      '/transactions/restore',
      (x) => ({ transactions: [{ transaction_id: x, category_id: 1, category_source: 'user' }] }),
    ],
    ['POST', `/owed/${splitId}/paybacks`, (x) => ({ transaction_id: x })],
  ];
  for (const [method, path, getBody] of asks) {
    const [actual, expected] = [
      await callAs(OWNER_ID, method, path, getBody(id)),
      await callAs(OWNER_ID, method, path, getBody('nothing')),
    ];
    assert.equal(actual.replaceAll(id, 'nothing'), expected, `${method} ${path}`);
    assert.deepEqual(getTables(db), before, `${method} ${path} changed something`);
  }
});

// ---- Every path -------------------------------------------------------------------------

test('every id in a path is guarded, or is of something everyone shares', async (t) => {
  const { routes } = await start(t);
  // Not an account's: categories, rules, funds, goals, people, passkeys, and who owes whom (its service checks the person).
  const SHARED_PARAMS = ['id', 'month', 'year', 'categoryId', 'personId'];
  // Held accounts are only answered by who linked them (SimplefinAccountService).
  const CHECKED_ELSEWHERE = ['heldId'];
  const known = [...Object.keys(GUARDED_PARAMS), ...SHARED_PARAMS, ...CHECKED_ELSEWHERE];
  const params = routes.flatMap((route) => [...route.matchAll(/:(\w+)/g)].map(([, param]) => ({ route, param })));
  assert.deepEqual(
    params.filter(({ param }) => !known.includes(param)),
    [],
  );
  assert.deepEqual(
    params
      .filter(({ param }) => param === 'id')
      .map(({ route }) => route.split(' ')[1].split('/:id')[0])
      .filter((path, i, all) => all.indexOf(path) === i)
      .toSorted(),
    [
      '/categories',
      '/fund-contributions',
      '/funds',
      '/goals',
      '/passkeys',
      '/people',
      '/rules',
      '/shared/costs',
      '/shared/payments',
    ],
    'an id of an account, or of what belongs to one, is named for it (GUARDED_PARAMS)',
  );
});
