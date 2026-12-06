import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { loadConfig, isDemoMode, DEMO_PASSCODE } from '../../src/config/config.ts';
import { seedDemo, clearDemo, hasDemoData } from '../../src/domains/demo/demo.ts';
import { VERSION } from '../../src/config/version.ts';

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
  const n = seedDemo(db, { encryptionKey: randomBytes(32), timezone: 'America/Denver' });
  assert.ok(n > 50, `expected many transactions, got ${n}`);
  assert.equal(hasDemoData(db), true);
  assert.ok(db.prepare("SELECT COUNT(*) AS c FROM accounts WHERE item_id LIKE 'demo-%'").get().c >= 5);
  clearDemo(db);
  assert.equal(hasDemoData(db), false);
});

test('demo mode: health says so, linking is off, and Sync leaves demo data alone', async (t) => {
  const db = openDatabase(':memory:');
  const config = loadConfig({ DEMO_MODE: 'true' });
  seedDemo(db, config);
  const plaidCalls = [];
  const plaid = new Proxy(
    {},
    {
      get: (_, name) => async () => {
        plaidCalls.push(name);
        throw new Error('no Plaid in demo');
      },
    },
  );
  const app = createApp({ db, plaid, config });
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
  assert.deepEqual(plaidCalls, []);
});

test('health says little without a login; the version is behind the passcode', async (t) => {
  const db = openDatabase(':memory:');
  const passcode = 'x'.repeat(12);
  const app = createApp({
    db,
    plaid: {},
    config: { appPasscode: passcode, encryptionKey: randomBytes(32), plaidEnv: 'sandbox' },
  });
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
    { version: VERSION, plaidEnv: 'sandbox', demo: false, timezone: 'America/Denver', today: undefined },
  );
  assert.match(info.today, /^\d{4}-\d{2}-\d{2}$/);
});
