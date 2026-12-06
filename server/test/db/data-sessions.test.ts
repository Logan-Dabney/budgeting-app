import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, createData } from '../../src/db/index.ts';

function setup() {
  const db = openDatabase(':memory:');
  const data = createData(db);
  const hashes = () =>
    db
      .prepare('SELECT token_hash FROM sessions ORDER BY token_hash')
      .all()
      .map((r) => r.token_hash);
  return { db, passkeys: data.sessions.passkeys, sessions: data.sessions.sessions, hashes };
}

test('passkeys: add (a second add keeps the first), look up, list, count, mark used, remove', () => {
  const { db, passkeys } = setup();
  assert.equal(passkeys.count(), 0);
  passkeys.insert('key-a', 'pub-a', 0, '["internal"]', 'Phone');
  passkeys.insert('key-a', 'pub-other', 9, null, 'Other');
  db.prepare("UPDATE passkeys SET created_at = '2026-01-01 00:00:00' WHERE id = 'key-a'").run();
  passkeys.insert('key-b', 'pub-b', 3, null, 'Laptop');
  assert.equal(passkeys.count(), 2);

  const a = passkeys.byId('key-a');
  assert.deepEqual(
    [a.public_key, a.counter, a.transports, a.name, a.last_used_at],
    ['pub-a', 0, '["internal"]', 'Phone', null],
  );
  assert.equal(passkeys.byId('nope'), undefined);
  assert.deepEqual(
    passkeys.all().map((k) => k.id),
    ['key-a', 'key-b'],
  );
  assert.deepEqual(
    passkeys.list().map((k) => ({ ...k, created_at: typeof k.created_at })),
    [
      { id: 'key-a', name: 'Phone', created_at: 'string', last_used_at: null },
      { id: 'key-b', name: 'Laptop', created_at: 'string', last_used_at: null },
    ],
  );

  passkeys.markUsed(7, 'key-a');
  const used = passkeys.byId('key-a');
  assert.equal(used.counter, 7);
  assert.match(used.last_used_at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.equal(passkeys.byId('key-b').counter, 3, 'only that key');

  assert.equal(passkeys.remove('key-a'), 1);
  assert.equal(passkeys.remove('key-a'), 0);
  assert.equal(passkeys.count(), 1);
});

test('sessions: add, look up, keep alive, end; a removed key ends its sessions', () => {
  const { db, passkeys, sessions, hashes } = setup();
  passkeys.insert('key-a', 'pub-a', 0, null, 'Phone');
  sessions.insert('h-face', 'key-a', 1000, 1000, 0, null);
  sessions.insert('h-code', null, 2000, 2500, 1, 'mark-1');

  assert.deepEqual(
    { ...sessions.byHash('h-code') },
    {
      token_hash: 'h-code',
      passkey_id: null,
      created_at: 2000,
      last_used_at: 2500,
      lasting: 1,
      passcode_mark: 'mark-1',
    },
  );
  assert.equal(sessions.byHash('nope'), undefined);

  sessions.touch(9000, 'h-face');
  assert.deepEqual([sessions.byHash('h-face').created_at, sessions.byHash('h-face').last_used_at], [1000, 9000]);
  assert.equal(sessions.byHash('h-code').last_used_at, 2500, 'only that session');

  sessions.remove('h-code');
  assert.deepEqual(hashes(), ['h-face']);

  passkeys.remove('key-a');
  assert.deepEqual(hashes(), [], 'sessions opened with the key end with it');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passkeys').get().n, 0);
});

test('sessions: expired ones go, with longer limits for lasting ones', () => {
  const { sessions, hashes } = setup();
  // Cut-offs: ordinary sessions idle before 100 or made before 50; any session
  // idle before 20 or made before 10.
  sessions.insert('fresh', null, 60, 120, 0, null);
  sessions.insert('idle', null, 60, 99, 0, null);
  sessions.insert('old', null, 49, 200, 0, null);
  sessions.insert('edge', null, 50, 100, 0, null);
  sessions.insert('lasting-idle-ok', null, 30, 30, 1, 'm');
  sessions.insert('lasting-idle', null, 30, 19, 1, 'm');
  sessions.insert('lasting-old', null, 9, 300, 1, 'm');
  sessions.removeExpired(100, 50, 20, 10);
  assert.deepEqual(hashes(), ['edge', 'fresh', 'lasting-idle-ok']);
});

test('sessions: a changed passcode ends the other passcode sessions, never Face ID ones', () => {
  const { sessions, hashes } = setup();
  sessions.insert('face', null, 1, 1, 0, null);
  sessions.insert('old-code', null, 1, 1, 1, 'old-mark');
  sessions.insert('new-code', null, 1, 1, 0, 'new-mark');
  sessions.removeOtherPasscodes('new-mark');
  assert.deepEqual(hashes(), ['face', 'new-code']);
});
