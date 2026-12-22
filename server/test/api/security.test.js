import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';
import { createPasscodeGuard } from '../../src/api/middleware/auth.ts';
import { isPushEndpoint } from '../../src/domains/alerts/push-service.ts';

const config = { appPasscode: 'correct-horse-battery', encryptionKey: randomBytes(32), plaidEnv: 'sandbox' };

async function start(guardOptions = {}) {
  const db = openDatabase(':memory:');
  const app = createApp({ ...buildTestWiring(db, { config }), getConfig: () => config, guardOptions });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { body, pass = config.appPasscode } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(pass ? { Authorization: `Passcode ${pass}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
  };
  return { db, server, call };
}

test('wrong passcodes lock the API, even for the right passcode, then it unlocks', async () => {
  let clock = 1_000_000;
  const logs = [];
  const guard = createPasscodeGuard('right', {
    freeTries: 3,
    baseLockMs: 1000,
    now: () => clock,
    log: (m) => logs.push(m),
  });
  const run = (pass) => {
    let status = 200;
    const res = {
      set() {
        return this;
      },
      status(s) {
        status = s;
        return this;
      },
      json() {
        return this;
      },
    };
    guard(pass || '', res, () => {});
    return status;
  };
  assert.equal(run('right'), 200);
  assert.equal(run('a'), 401);
  assert.equal(run('b'), 401);
  assert.equal(run('c'), 401); // third miss starts a 1s lock
  assert.equal(run('right'), 429); // locked: even the right passcode waits
  clock += 1001;
  assert.equal(run('d'), 401); // fourth miss: 2s lock
  clock += 1500;
  assert.equal(run('right'), 429);
  clock += 600;
  assert.equal(run('right'), 200); // success resets the count
  assert.equal(run('e'), 401);
  assert.equal(logs.length, 2);
  assert.ok(logs.every((m) => !m.includes('right')));
});

test('API responses carry security headers and are not cached', async (t) => {
  const { server, call } = await start();
  t.after(() => server.close());
  const res = await call('GET', '/api/categories');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('the server answers 429 after repeated wrong passcodes', async (t) => {
  const { server, call } = await start({ freeTries: 2, log: () => {} });
  t.after(() => server.close());
  const wrong = await call('GET', '/api/items', { pass: 'nope' });
  assert.equal(wrong.status, 401);
  // Marked as a wrong passcode, so the app doesn't take it for an ended session.
  assert.equal(wrong.body.passcode, true);
  assert.equal((await call('GET', '/api/items', { pass: 'nope2' })).status, 401);
  const locked = await call('GET', '/api/items');
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get('retry-after')) > 0);
  // Says how long, and that the right passcode waits too.
  assert.match(locked.body.error, /Try again in 1 minute\. Until then, even the right passcode/);
  assert.equal((await call('GET', '/api/health', { pass: null })).status, 200);
});

test('push subscriptions must point at a real push service', async (t) => {
  const { db, server, call } = await start();
  t.after(() => server.close());
  const keys = { p256dh: 'BKey', auth: 'auth' };
  const bad = await call('POST', '/api/push/subscribe', {
    body: { subscription: { endpoint: 'http://192.168.1.10/admin', keys } },
  });
  assert.equal(bad.status, 400);
  const ok = await call('POST', '/api/push/subscribe', {
    body: { subscription: { endpoint: 'https://web.push.apple.com/QabcDEF', keys, extra: 'x'.repeat(10) } },
  });
  assert.equal(ok.status, 200);
  const saved = JSON.parse(db.prepare('SELECT subscription FROM push_subscriptions').get().subscription);
  assert.deepEqual(Object.keys(saved).sort(), ['endpoint', 'expirationTime', 'keys']);

  assert.equal(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true);
  assert.equal(isPushEndpoint('https://web.push.apple.com.evil.example/x'), false);
  assert.equal(isPushEndpoint('https://web.push.apple.com:8443/x'), false);
  assert.equal(isPushEndpoint('https://localhost/x'), false);
  assert.equal(isPushEndpoint('not a url'), false);
});
