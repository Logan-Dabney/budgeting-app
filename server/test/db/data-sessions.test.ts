import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildStores } from '../wiring.ts';

// The one person a new database has.
const OWNER = 1;

function setup() {
  const db = openDatabase(':memory:');
  const stores = buildStores(db);
  const hashes = () =>
    db
      .prepare('SELECT token_hash FROM sessions ORDER BY token_hash')
      .all()
      .map((r) => r.token_hash);
  return { db, passkeys: stores.passkeys, sessions: stores.sessions, hashes };
}

test('passkeys: add (a second add keeps the first), look up, list, count, mark used, remove', () => {
  const { db, passkeys } = setup();
  assert.equal(passkeys.countPasskeys(), 0);
  passkeys.insertPasskey({
    id: 'key-a',
    person_id: OWNER,
    public_key: 'pub-a',
    counter: 0,
    transports: '["internal"]',
    name: 'Phone',
  });
  passkeys.insertPasskey({
    id: 'key-a',
    person_id: OWNER,
    public_key: 'pub-other',
    counter: 9,
    transports: null,
    name: 'Other',
  });
  db.prepare("UPDATE passkeys SET created_at = '2026-01-01 00:00:00' WHERE id = 'key-a'").run();
  passkeys.insertPasskey({
    id: 'key-b',
    person_id: OWNER,
    public_key: 'pub-b',
    counter: 3,
    transports: null,
    name: 'Laptop',
  });
  assert.equal(passkeys.countPasskeys(), 2);

  const a = passkeys.getPasskeyById('key-a');
  assert.ok(a);
  assert.deepEqual(
    [a.public_key, a.counter, a.transports, a.name, a.last_used_at],
    ['pub-a', 0, '["internal"]', 'Phone', null],
  );
  assert.equal(passkeys.getPasskeyById('nope'), undefined);
  assert.deepEqual(
    passkeys.getPasskeysOldestFirst().map((k) => k.id),
    ['key-a', 'key-b'],
  );
  assert.deepEqual(
    passkeys.getPasskeySummariesOldestFirst(OWNER).map((k) => ({ ...k, created_at: typeof k.created_at })),
    [
      { id: 'key-a', name: 'Phone', created_at: 'string', last_used_at: null },
      { id: 'key-b', name: 'Laptop', created_at: 'string', last_used_at: null },
    ],
  );

  passkeys.markPasskeyUsed('key-a', 7);
  const used = passkeys.getPasskeyById('key-a');
  assert.ok(used);
  assert.equal(used.counter, 7);
  assert.match(used.last_used_at ?? '', /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.equal(passkeys.getPasskeyById('key-b')?.counter, 3, 'only that key');

  assert.equal(passkeys.deletePasskey('key-a', OWNER), 1);
  assert.equal(passkeys.deletePasskey('key-a', OWNER), 0);
  assert.equal(passkeys.countPasskeys(), 1);
});

test('sessions: add, look up, keep alive, end; a removed key ends its sessions', () => {
  const { db, passkeys, sessions, hashes } = setup();
  passkeys.insertPasskey({
    id: 'key-a',
    person_id: OWNER,
    public_key: 'pub-a',
    counter: 0,
    transports: null,
    name: 'Phone',
  });
  sessions.insertSession({
    token_hash: 'h-face',
    person_id: OWNER,
    passkey_id: 'key-a',
    created_at: 1000,
    last_used_at: 1000,
    lasting: 0,
    passcode_mark: null,
  });
  sessions.insertSession({
    token_hash: 'h-code',
    person_id: OWNER,
    passkey_id: null,
    created_at: 2000,
    last_used_at: 2500,
    lasting: 1,
    passcode_mark: 'mark-1',
  });

  assert.deepEqual(
    { ...sessions.getSessionByHash('h-code') },
    {
      token_hash: 'h-code',
      person_id: OWNER,
      passkey_id: null,
      created_at: 2000,
      last_used_at: 2500,
      lasting: 1,
      passcode_mark: 'mark-1',
    },
  );
  assert.equal(sessions.getSessionByHash('nope'), undefined);

  sessions.setSessionLastUsedAt('h-face', 9000);
  assert.deepEqual(
    [sessions.getSessionByHash('h-face')?.created_at, sessions.getSessionByHash('h-face')?.last_used_at],
    [1000, 9000],
  );
  assert.equal(sessions.getSessionByHash('h-code')?.last_used_at, 2500, 'only that session');

  sessions.deleteSession('h-code');
  assert.deepEqual(hashes(), ['h-face']);

  passkeys.deletePasskey('key-a', OWNER);
  assert.deepEqual(hashes(), [], 'sessions opened with the key end with it');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passkeys').get()?.n, 0);
});

test('sessions: expired ones go, with longer limits for lasting ones', () => {
  const { sessions, hashes } = setup();
  // Cut-offs: ordinary sessions idle before 100 or made before 50; any session
  // idle before 20 or made before 10.
  sessions.insertSession({
    token_hash: 'fresh',
    person_id: OWNER,
    passkey_id: null,
    created_at: 60,
    last_used_at: 120,
    lasting: 0,
    passcode_mark: null,
  });
  sessions.insertSession({
    token_hash: 'idle',
    person_id: OWNER,
    passkey_id: null,
    created_at: 60,
    last_used_at: 99,
    lasting: 0,
    passcode_mark: null,
  });
  sessions.insertSession({
    token_hash: 'old',
    person_id: OWNER,
    passkey_id: null,
    created_at: 49,
    last_used_at: 200,
    lasting: 0,
    passcode_mark: null,
  });
  sessions.insertSession({
    token_hash: 'edge',
    person_id: OWNER,
    passkey_id: null,
    created_at: 50,
    last_used_at: 100,
    lasting: 0,
    passcode_mark: null,
  });
  sessions.insertSession({
    token_hash: 'lasting-idle-ok',
    person_id: OWNER,
    passkey_id: null,
    created_at: 30,
    last_used_at: 30,
    lasting: 1,
    passcode_mark: 'm',
  });
  sessions.insertSession({
    token_hash: 'lasting-idle',
    person_id: OWNER,
    passkey_id: null,
    created_at: 30,
    last_used_at: 19,
    lasting: 1,
    passcode_mark: 'm',
  });
  sessions.insertSession({
    token_hash: 'lasting-old',
    person_id: OWNER,
    passkey_id: null,
    created_at: 9,
    last_used_at: 300,
    lasting: 1,
    passcode_mark: 'm',
  });
  sessions.deleteExpiredSessions({ idleBefore: 100, maxBefore: 50, lastingIdleBefore: 20, lastingMaxBefore: 10 });
  assert.deepEqual(hashes(), ['edge', 'fresh', 'lasting-idle-ok']);
});

test('sessions: a changed passcode ends the other passcode sessions, never Face ID ones', () => {
  const { sessions, hashes } = setup();
  sessions.insertSession({
    token_hash: 'face',
    person_id: OWNER,
    passkey_id: null,
    created_at: 1,
    last_used_at: 1,
    lasting: 0,
    passcode_mark: null,
  });
  sessions.insertSession({
    token_hash: 'old-code',
    person_id: OWNER,
    passkey_id: null,
    created_at: 1,
    last_used_at: 1,
    lasting: 1,
    passcode_mark: 'old-mark',
  });
  sessions.insertSession({
    token_hash: 'new-code',
    person_id: OWNER,
    passkey_id: null,
    created_at: 1,
    last_used_at: 1,
    lasting: 0,
    passcode_mark: 'new-mark',
  });
  sessions.deletePasscodeSessionsExcept(OWNER, 'new-mark');
  assert.deepEqual(hashes(), ['face', 'new-code']);
});
