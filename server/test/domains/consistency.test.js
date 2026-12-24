import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase, transaction } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { encrypt } from '../../src/utils/crypto.ts';
import { plaidClient } from '../../src/clients/plaid/plaid-client.ts';
import { buildTestWiring } from '../wiring.ts';

// The one sync service, with Plaid answering from `plaid` and tokens read with `key`.
const syncService = (db, plaid, key) =>
  buildTestWiring(db, { plaid: plaidClient(plaid), config: { encryptionKey: key } }).services.syncService;

test('transactions nest: an inner failure rolls back only its own part', () => {
  const db = openDatabase(':memory:');
  db.exec('CREATE TABLE t (v INTEGER)');
  transaction(db, () => {
    db.prepare('INSERT INTO t VALUES (1)').run();
    assert.throws(
      () =>
        transaction(db, () => {
          db.prepare('INSERT INTO t VALUES (2)').run();
          throw new Error('inner');
        }),
      /inner/,
    );
    transaction(db, () => db.prepare('INSERT INTO t VALUES (3)').run());
  });
  assert.deepEqual(
    db
      .prepare('SELECT v FROM t ORDER BY v')
      .all()
      .map((r) => r.v),
    [1, 3],
  );
  // An outer failure undoes everything, inner parts included.
  assert.throws(
    () =>
      transaction(db, () => {
        transaction(db, () => db.prepare('INSERT INTO t VALUES (4)').run());
        throw new Error('outer');
      }),
    /outer/,
  );
  assert.deepEqual(
    db
      .prepare('SELECT v FROM t ORDER BY v')
      .all()
      .map((r) => r.v),
    [1, 3],
  );
  // And it's usable again afterwards.
  transaction(db, () => db.prepare('INSERT INTO t VALUES (5)').run());
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM t').get().n, 3);
});

test('two syncs of the same connection share one Plaid run', async () => {
  const db = openDatabase(':memory:');
  const key = randomBytes(32);
  db.prepare("INSERT INTO items (item_id, access_token_enc, kind) VALUES ('i1', ?, 'bank')").run(encrypt('tok', key));
  const item = db.prepare("SELECT * FROM items WHERE item_id = 'i1'").get();
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const plaid = {
    transactionsSync: async () => {
      calls++;
      await gate;
      return { data: { added: [], modified: [], removed: [], has_more: false, next_cursor: 'c1', accounts: [] } };
    },
    accountsGet: async () => ({ data: { accounts: [] } }),
  };
  const sync = syncService(db, plaid, key);
  const a = sync.syncConnection(item, 'auto');
  const b = sync.syncAllConnections('auto');
  release();
  const [first, all] = await Promise.all([a, b]);
  assert.equal(calls, 1);
  assert.deepEqual(all.i1, first);
  // Once finished, a new sync runs again.
  await sync.syncConnection(item, 'auto');
  assert.equal(calls, 2);
});

test('the Sync button and the auto-sync timer share one Plaid run', async (t) => {
  const db = openDatabase(':memory:');
  const config = { appPasscode: 'test-pass', encryptionKey: randomBytes(32), plaidEnv: 'sandbox', timezone: 'UTC' };
  db.prepare("INSERT INTO items (item_id, access_token_enc, kind, linked_by) VALUES ('i1', ?, 'bank', 1)").run(
    encrypt('tok', config.encryptionKey),
  );
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const plaid = {
    transactionsSync: async () => {
      calls++;
      await gate;
      return { data: { added: [], modified: [], removed: [], has_more: false, next_cursor: 'c1', accounts: [] } };
    },
    accountsGet: async () => ({ data: { accounts: [] } }),
  };
  // As index.ts wires it: the routes and the timer get the same services.
  const { stores, services } = buildTestWiring(db, { plaid: plaidClient(plaid), config });
  const app = createApp({ stores, services, getConfig: () => config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  const button = fetch(`http://127.0.0.1:${server.address().port}/api/sync`, {
    method: 'POST',
    headers: { Authorization: 'Passcode test-pass' },
  });
  while (calls === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  const timer = services.syncService.syncAllConnections('auto'); // what the auto-sync timer runs
  release();
  const [res, fromTimer] = await Promise.all([button, timer]);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), fromTimer);
  assert.equal(calls, 1);
});

test('a sync reads the connection afresh: newest cursor, and nothing for a removed one', async () => {
  const db = openDatabase(':memory:');
  const key = randomBytes(32);
  db.prepare("INSERT INTO items (item_id, access_token_enc, kind) VALUES ('i1', ?, 'bank')").run(encrypt('tok', key));
  const stale = db.prepare("SELECT * FROM items WHERE item_id = 'i1'").get();
  const cursors = [];
  const plaid = {
    transactionsSync: async ({ cursor }) => {
      cursors.push(cursor ?? null);
      return { data: { added: [], modified: [], removed: [], has_more: false, next_cursor: 'c1', accounts: [] } };
    },
    accountsGet: async () => ({ data: { accounts: [] } }),
  };
  const sync = syncService(db, plaid, key);
  await sync.syncConnection(stale, 'auto');
  await sync.syncConnection(stale, 'auto');
  assert.deepEqual(cursors, [null, 'c1']);
  db.prepare("DELETE FROM items WHERE item_id = 'i1'").run();
  assert.deepEqual(await sync.syncConnection(stale, 'auto'), { removed: true });
  assert.equal(cursors.length, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM items').get().n, 0);
});
