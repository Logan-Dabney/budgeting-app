import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring } from '../wiring.ts';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

async function start(t, { passcode = 'right-passcode-1', db = openDatabase(':memory:'), key = randomBytes(32) } = {}) {
  let clock = Date.UTC(2026, 11, 6, 18);
  const config = { appPasscode: passcode, encryptionKey: key, plaidEnv: 'sandbox' };
  const now = () => new Date(clock);
  const app = createApp({
    ...buildTestWiring(db, { config, now }),
    getConfig: () => config,
    now,
    guardOptions: { log: () => {} },
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const send = async (path, { auth, body } = {}) => {
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(auth ? { Authorization: auth } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  return {
    db,
    send,
    login: (pass, remember = false) => send('/login', { body: { passcode: pass, remember } }),
    items: async (auth) => (await send('/items', { auth })).status,
    advance: (ms) => (clock += ms),
  };
}

test('the passcode is traded for a session once, and the session opens the API', async (t) => {
  const { login, items } = await start(t);
  const { status, body } = await login('right-passcode-1');
  assert.equal(status, 200);
  assert.match(body.token, /^s_/);
  assert.equal(await items(`Session ${body.token}`), 200);
  // The passcode itself is not a session.
  assert.equal(await items('Session right-passcode-1'), 401);
  // Scripts may still send the passcode, labelled as one.
  assert.equal(await items('Passcode right-passcode-1'), 200);
});

test('wrong passcodes lock sign-in and the API; ended sessions and missing headers never count', async (t) => {
  const { login, items } = await start(t);
  const ended = `Session s_${randomBytes(32).toString('base64url')}`;
  for (let i = 0; i < 10; i++) assert.equal(await items(ended), 401);
  for (let i = 0; i < 10; i++) assert.equal(await items(undefined), 401);
  assert.equal((await login('right-passcode-1')).status, 200);

  for (let i = 0; i < 3; i++) {
    const wrong = await login(`wrong-${i}`);
    assert.equal(wrong.status, 401);
    // Marked, so the app says the passcode was wrong instead of locking.
    assert.equal(wrong.body.passcode, true);
  }
  assert.equal(await items('Passcode wrong-3'), 401);
  assert.equal(await items('Passcode wrong-4'), 401); // fifth miss: locked
  assert.equal((await login('right-passcode-1')).status, 429);
  assert.equal(await items('Passcode right-passcode-1'), 429);
});

test('any passcode works, even one shaped like a session token', async (t) => {
  for (const passcode of ['s_abcdefghijkl', `s_${randomBytes(32).toString('base64url')}`]) {
    const { login, items } = await start(t, { passcode });
    const { body } = await login(passcode);
    assert.equal(await items(`Session ${body.token}`), 200);
    assert.equal(await items(`Passcode ${passcode}`), 200);
  }
});

test('a remembered sign-in lasts 30 days without use; a plain one 30 minutes', async (t) => {
  const { login, items, advance } = await start(t);
  const plain = `Session ${(await login('right-passcode-1')).body.token}`;
  const kept = (await login('right-passcode-1', true)).body;
  assert.equal(kept.expiresInSeconds, 30 * 24 * 60 * 60);
  advance(31 * MINUTE);
  assert.equal(await items(plain), 401);
  assert.equal(await items(`Session ${kept.token}`), 200);
  advance(29 * DAY); // used since, so the 30 days start again
  assert.equal(await items(`Session ${kept.token}`), 200);
  advance(31 * DAY);
  assert.equal(await items(`Session ${kept.token}`), 401);
});

test('changing the passcode signs out every passcode session', async (t) => {
  const db = openDatabase(':memory:');
  const key = randomBytes(32);
  const before = await start(t, { db, key });
  const token = (await before.login('right-passcode-1', true)).body.token;
  assert.equal(await before.items(`Session ${token}`), 200);
  const after = await start(t, { db, key, passcode: 'a-new-passcode-2' });
  assert.equal(await after.items(`Session ${token}`), 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
});

test('going back to an earlier passcode does not bring its sessions back', async (t) => {
  const db = openDatabase(':memory:');
  const key = randomBytes(32);
  const a = await start(t, { db, key });
  const token = (await a.login('right-passcode-1', true)).body.token;
  await start(t, { db, key, passcode: 'a-new-passcode-2' });
  const again = await start(t, { db, key });
  assert.equal(await again.items(`Session ${token}`), 401);
});

test('an empty sign-in is refused without counting toward the lockout', async (t) => {
  const { login, send, items } = await start(t);
  for (let i = 0; i < 10; i++) assert.equal((await login('')).status, 400);
  for (let i = 0; i < 10; i++) assert.equal((await send('/login', { body: {} })).status, 400);
  assert.equal(await items('Passcode right-passcode-1'), 200);
});

test('signing out ends the session', async (t) => {
  const { login, items, send } = await start(t);
  const auth = `Session ${(await login('right-passcode-1', true)).body.token}`;
  assert.equal((await send('/logout', { auth, body: {} })).status, 200);
  assert.equal(await items(auth), 401);
});

test('older app versions sending Bearer still work, and their wrong guesses still count', async (t) => {
  const { login, items } = await start(t, { passcode: 's_abcdefghijkl' });
  const { token } = (await login('s_abcdefghijkl')).body;
  assert.equal(await items(`Bearer ${token}`), 200);
  assert.equal(await items('Bearer s_abcdefghijkl'), 200);
  // An ended session (exact session shape) doesn't count...
  for (let i = 0; i < 10; i++) assert.equal(await items(`Bearer s_${randomBytes(32).toString('base64url')}`), 401);
  assert.equal(await items('Bearer s_abcdefghijkl'), 200);
  // ...but other s_ strings are passcode guesses.
  for (let i = 0; i < 5; i++) assert.equal(await items(`Bearer s_wrong-${i}`), 401);
  assert.equal(await items('Bearer s_abcdefghijkl'), 429);
});
