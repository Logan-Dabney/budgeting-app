import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { loadConfig, autoSyncHours } from '../src/config.js';
import { MAX_AUTO_SYNC_HOURS } from '../src/constants.js';
import { isDate } from '../src/dates.js';

const PASS = 'test-passcode-123';

async function start(t, { db = openDatabase(':memory:') } = {}) {
  const app = createApp({
    db,
    plaid: {},
    config: { appPasscode: PASS, encryptionKey: randomBytes(32), plaidEnv: 'sandbox' },
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api`;
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${PASS}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
}

const baseEnv = {
  PLAID_CLIENT_ID: 'id',
  PLAID_SECRET: 'secret',
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  APP_PASSCODE: 'a-long-passcode',
};

test('an s_ passcode unlocks the app, and s_ guesses still count toward the lockout', async (t) => {
  const passcode = 's_abcdefghijkl';
  assert.equal(loadConfig({ ...baseEnv, APP_PASSCODE: passcode }).appPasscode, passcode);
  const app = createApp({
    db: openDatabase(':memory:'),
    plaid: {},
    config: { appPasscode: passcode, encryptionKey: randomBytes(32), plaidEnv: 'sandbox' },
    guardOptions: { log: () => {} },
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  const get = async (token) =>
    (
      await fetch(`http://127.0.0.1:${server.address().port}/api/items`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).status;
  assert.equal(await get(passcode), 200);
  // An ended Face ID session gets a 401 that doesn't count, however many times it's sent.
  const staleSession = 's_' + randomBytes(32).toString('base64url');
  for (let i = 0; i < 10; i++) assert.equal(await get(staleSession), 401);
  assert.equal(await get(passcode), 200);
  // Wrong guesses that merely start with s_ count, so they lock the API, the right passcode included.
  for (let i = 0; i < 4; i++) assert.equal(await get(`s_wrong-${i}`), 401);
  assert.equal(await get('s_wrong-last'), 401);
  assert.equal(await get(passcode), 429);
});

test('a passcode with the exact shape of a session token is refused at startup', () => {
  const sessionShaped = 's_' + randomBytes(32).toString('base64url');
  assert.throws(() => loadConfig({ ...baseEnv, APP_PASSCODE: sessionShaped }), /exact shape of a Face ID session/);
});

test('AUTO_SYNC_HOURS is kept in a safe range', () => {
  assert.equal(autoSyncHours(undefined), 6);
  assert.equal(autoSyncHours(''), 6);
  assert.equal(autoSyncHours('0'), 0);
  assert.equal(autoSyncHours('12'), 12);
  assert.equal(autoSyncHours('720'), MAX_AUTO_SYNC_HOURS);
  assert.equal(autoSyncHours('0.001'), 0.25);
  assert.throws(() => autoSyncHours('-1'), /AUTO_SYNC_HOURS/);
  assert.throws(() => autoSyncHours('often'), /AUTO_SYNC_HOURS/);
  // Always below setInterval's limit of 2^31-1 ms.
  assert.ok(MAX_AUTO_SYNC_HOURS * 3600000 < 2 ** 31 - 1);
  assert.equal(loadConfig({ ...baseEnv, AUTO_SYNC_HOURS: '720' }).autoSyncHours, MAX_AUTO_SYNC_HOURS);
});

test('categories only accept a known kind and known fields', async (t) => {
  const call = await start(t);
  const bad = await call('POST', '/categories', { name: 'x', kind: 'nope' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /kind must be one of/);
  const made = await call('POST', '/categories', { name: 'Pets', kind: 'expense', monthly_budget: 50 });
  assert.equal(made.status, 201);
  assert.equal((await call('PUT', `/categories/${made.body.id}`, { kind: 'nope' })).status, 400);
  assert.equal((await call('PUT', `/categories/${made.body.id}`, { name: '  ' })).status, 400);
  const changed = await call('PUT', `/categories/${made.body.id}`, { monthly_budget: 75, id: 999 });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.id, made.body.id);
  assert.equal(changed.body.monthly_budget, 75);
  assert.equal(changed.body.name, 'Pets');
});

test('the weekly digest wants a real YYYY-MM-DD date', async (t) => {
  const call = await start(t);
  assert.equal((await call('GET', '/digest?date=garbage')).status, 400);
  assert.equal((await call('GET', '/digest?date=2026-02-30')).status, 400);
  assert.equal((await call('GET', '/digest?date=2026-11-30')).status, 200);
  assert.equal((await call('GET', '/digest')).status, 200);
  assert.ok(isDate('2024-02-29'));
  assert.ok(!isDate('2026-1-05'));
});

test('unexpected server errors stay in the log, not the response', async (t) => {
  const db = openDatabase(':memory:');
  const call = await start(t, { db });
  // Break the database underneath a route that goes through the error handler.
  db.exec('DROP TABLE categories');
  const original = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(' '));
  t.after(() => {
    console.error = original;
  });
  const res = await call('POST', '/categories', { name: 'x' });
  assert.equal(res.status, 500);
  assert.equal(res.body.error, 'Something went wrong. The server log has details.');
  assert.ok(logged.some((line) => /categories/.test(line)));
});

test('errors meant for the app keep their status and message', async (t) => {
  const call = await start(t);
  const missing = await call('DELETE', '/funds/999');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error, 'Not found');
  const badMonth = await call('GET', '/summary?month=nope');
  assert.equal(badMonth.status, 400);
  assert.equal(badMonth.body.error, 'month must look like YYYY-MM');
  const badYear = await call('GET', '/taxes?year=1900');
  assert.equal(badYear.status, 400);
  assert.equal(badYear.body.error, 'Pick a year');
});
