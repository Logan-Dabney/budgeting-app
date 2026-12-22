import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../src/db/index.ts';
import { createApp } from '../../src/app.ts';
import { buildTestWiring, tickDeps } from '../wiring.ts';
import { scheduledTick } from '../../src/jobs/scheduler.ts';
import { encryptBackup, decryptBackup, pickExpired, setupProblem } from '../../src/domains/backup/backup-service.ts';
import { backupConfig } from '../../src/config/limits.ts';

const PASS = 'correct horse battery';
const tz = 'America/Denver';
const tempDir = () => mkdtempSync(join(tmpdir(), 'bk-test-'));

function seededDb() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO items (item_id, access_token_enc, institution_name) VALUES ('item1', 'x', 'Bank')").run();
  db.prepare("INSERT INTO accounts (account_id, item_id, name) VALUES ('acc1', 'item1', 'Checking')").run();
  db.prepare(
    "INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES ('t1', 'acc1', '2026-12-01', 'Costco', 84.12)",
  ).run();
  return db;
}

test('encrypt/decrypt round trip; wrong passphrase and tampering are caught', () => {
  const plain = Buffer.from('SQLite format 3\0 and some data');
  const enc = encryptBackup(plain, PASS);
  assert.ok(!enc.includes(Buffer.from('some data')));
  assert.deepEqual(decryptBackup(enc, PASS), plain);
  assert.throws(() => decryptBackup(enc, 'wrong passphrase!'), /Wrong passphrase/);
  const bad = Buffer.from(enc);
  bad[bad.length - 20] ^= 1;
  assert.throws(() => decryptBackup(bad, PASS), /Wrong passphrase|damaged/);
  const badHeader = Buffer.from(enc);
  badHeader[12] ^= 1; // inside the salt
  assert.throws(() => decryptBackup(badHeader, PASS));
  assert.throws(() => decryptBackup(Buffer.from('hello world, not a backup at all'), PASS), /Not a budget backup/);
});

test('config: off until folder and a long passphrase are set; numbers clamped', () => {
  assert.match(setupProblem(backupConfig({})), /BACKUP_DIR/);
  assert.match(setupProblem(backupConfig({ BACKUP_DIR: '/b' })), /no passphrase is set/);
  assert.match(setupProblem(backupConfig({ BACKUP_DIR: '/b', BACKUP_PASSPHRASE: 'short' })), /12 characters/);
  const c = backupConfig({ BACKUP_DIR: '/b', BACKUP_PASSPHRASE: PASS, BACKUP_HOUR: '30', BACKUP_KEEP_DAILY: 'x' });
  assert.equal(setupProblem(c), null);
  assert.equal(c.hour, 23);
  assert.equal(c.keepDaily, 14);
  assert.equal(c.keepMonthly, 12);
});

test('rotation keeps the newest per day for N days and per month for M months', () => {
  const files = [];
  // Two a day for 60 days ending 2026-12-04.
  for (let i = 0; i < 60; i++) {
    const d = new Date(Date.UTC(2026, 11, 4 - i)).toISOString().slice(0, 10);
    files.push({ name: `budget-${d}-0300.db.gz.enc`, date: d }, { name: `budget-${d}-1500.db.gz.enc`, date: d });
  }
  const expired = new Set(pickExpired(files, { keepDaily: 3, keepMonthly: 2 }).map((f) => f.name));
  const kept = files
    .map((f) => f.name)
    .filter((n) => !expired.has(n))
    .sort();
  assert.deepEqual(kept, [
    'budget-2026-11-30-1500.db.gz.enc', // newest in November
    'budget-2026-12-02-1500.db.gz.enc',
    'budget-2026-12-03-1500.db.gz.enc',
    'budget-2026-12-04-1500.db.gz.enc', // newest in December, and today
  ]);
});

test('runBackup writes an encrypted, restorable file and prunes old ones', () => {
  const dir = tempDir();
  try {
    const db = seededDb();
    let now;
    const { backupService: backups } = buildTestWiring(db, { config: { timezone: tz }, now: () => now }).services;
    // An old backup that should go, and a stranger file that must never be touched.
    writeFileSync(join(dir, 'budget-2020-01-01-0300.db.gz.enc'), 'old');
    writeFileSync(join(dir, 'my-notes.txt'), 'keep me');
    const cfg = { dir, passphrase: PASS, hour: 3, keepDaily: 1, keepMonthly: 0 };
    now = new Date('2026-12-04T10:00:00Z');
    const r = backups.runBackup(cfg);
    assert.equal(r.file, 'budget-2026-12-04-0300.db.gz.enc');
    assert.deepEqual(r.deleted, ['budget-2020-01-01-0300.db.gz.enc']);
    assert.deepEqual(readdirSync(dir).sort(), ['budget-2026-12-04-0300.db.gz.enc', 'my-notes.txt']);
    const raw = readFileSync(join(dir, r.file));
    assert.ok(!raw.includes(Buffer.from('Costco')));
    // Same minute again: gets its own name.
    now = new Date('2026-12-04T10:00:30Z');
    const r2 = backups.runBackup(cfg);
    assert.equal(r2.file, 'budget-2026-12-04-0301.db.gz.enc');

    const out = join(dir, 'restored.db');
    writeFileSync(out, decryptBackup(raw, PASS));
    const restored = new DatabaseSync(out, { readOnly: true });
    assert.equal(restored.prepare('SELECT name FROM transactions').get().name, 'Costco');
    restored.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('nightly schedule: once a day after the hour, hourly retry, alert when stale', () => {
  const dir = tempDir();
  try {
    const db = seededDb();
    let now;
    const { backupService: backups } = buildTestWiring(db, { config: { timezone: tz }, now: () => now }).services;
    const cfg = { dir, passphrase: PASS, hour: 3, keepDaily: 14, keepMonthly: 12 };
    // The backup service, with the clock set.
    const at = (iso) => {
      now = new Date(iso);
      return backups;
    };
    assert.equal(at('2026-12-04T09:50:00Z').runBackupIfDue(cfg), null); // 2:50 AM Denver
    assert.equal(at('2026-12-04T10:05:00Z').runBackupIfDue(cfg).ok, true); // 3:05 AM
    assert.equal(at('2026-12-04T20:00:00Z').runBackupIfDue(cfg), null); // already done today
    assert.equal(at('2026-12-05T12:00:00Z').getBackupAlerts(cfg).length, 0);

    // The folder goes away (drive unplugged): fails, retries no more than hourly, then alerts.
    rmSync(dir, { recursive: true, force: true });
    const fail = at('2026-12-05T10:05:00Z').runBackupIfDue(cfg);
    assert.equal(fail.ok, false);
    assert.match(fail.error, /Can't write to the backup folder/);
    assert.equal(at('2026-12-05T10:30:00Z').runBackupIfDue(cfg), null);
    assert.equal(at('2026-12-05T11:06:00Z').runBackupIfDue(cfg).ok, false);
    const s = at('2026-12-05T23:00:00Z').getBackupStatus(cfg);
    assert.equal(s.stale, true);
    assert.equal(s.lastSuccess, '2026-12-04T10:05:00.000Z');
    const [alert] = at('2026-12-05T23:00:00Z').getBackupAlerts(cfg);
    assert.equal(alert.key, 'backup-stale-2026-12-04');
    assert.match(alert.body, /No backup in 1 day\..*Can't write/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a backup that crosses midnight counts for the day it was due', () => {
  const dir = tempDir();
  try {
    // 11:59:59.999 PM on Dec 4 in Denver; each look at the clock is a millisecond later.
    let clock = Date.parse('2026-12-05T06:59:59.999Z');
    const { backupService: backups } = buildTestWiring(seededDb(), {
      config: { timezone: tz },
      now: () => new Date(clock++),
    }).services;
    const cfg = { dir, passphrase: PASS, hour: 23, keepDaily: 14, keepMonthly: 12 };
    assert.equal(backups.runBackupIfDue(cfg).file, 'budget-2026-12-04-2359.db.gz.enc');
    clock = Date.parse('2026-12-06T06:30:00Z'); // the next night, 11:30 PM
    assert.equal(backups.runBackupIfDue(cfg)?.file, 'budget-2026-12-05-2330.db.gz.enc');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scheduled tick runs the backup and raises one alert when it stops', async () => {
  const dir = tempDir();
  try {
    const db = seededDb();
    const config = { timezone: tz, backup: { dir, passphrase: PASS, hour: 3, keepDaily: 14, keepMonthly: 12 } };
    let now;
    const wired = tickDeps(buildTestWiring(db, { config, now: () => now }));
    const tick = (iso) => {
      now = new Date(iso);
      return scheduledTick({ ...wired, getConfig: () => config });
    };
    await tick('2026-12-04T10:05:00Z');
    assert.equal(readdirSync(dir).length, 1);
    rmSync(dir, { recursive: true, force: true });
    const a = await tick('2026-12-06T10:05:00Z');
    assert.equal(a.filter((x) => x.kind === 'backup').length, 1);
    const b = await tick('2026-12-06T11:15:00Z');
    assert.equal(b.filter((x) => x.kind === 'backup').length, 0); // not again
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('API: status and back up now', async () => {
  const dir = tempDir();
  const db = seededDb();
  const config = {
    appPasscode: 'test-pass',
    encryptionKey: randomBytes(32),
    plaidEnv: 'sandbox',
    timezone: tz,
    backup: { dir, passphrase: PASS, hour: 3, keepDaily: 14, keepMonthly: 12 },
  };
  const app = createApp({ ...buildTestWiring(db, { config }), getConfig: () => config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/backup`;
  const headers = { Authorization: 'Passcode test-pass' };
  try {
    assert.equal((await fetch(base)).status, 401);
    let s = await (await fetch(base, { headers })).json();
    assert.equal(s.enabled, true);
    assert.equal(s.lastSuccess, null);
    const res = await fetch(base, { method: 'POST', headers });
    assert.equal(res.status, 200);
    s = await res.json();
    assert.equal(s.ok, true);
    assert.equal(s.count, 1);
    assert.ok(s.lastSuccess);

    // Not set up: says why.
    const config2 = { ...config, backup: backupConfig({}) };
    const app2 = createApp({ ...buildTestWiring(seededDb(), { config: config2 }), getConfig: () => config2 });
    const server2 = await new Promise((resolve) => {
      const x = app2.listen(0, () => resolve(x));
    });
    try {
      const url2 = `http://127.0.0.1:${server2.address().port}/api/backup`;
      const off = await (await fetch(url2, { headers })).json();
      assert.equal(off.enabled, false);
      assert.match(off.problem, /BACKUP_DIR/);
      const post = await fetch(url2, { method: 'POST', headers });
      assert.equal(post.status, 400);
    } finally {
      server2.close();
    }
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
