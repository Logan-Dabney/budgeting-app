// Automatic, encrypted, rotated backups of the database to a folder that should
// live off the server (a OneDrive folder, another drive, a NAS share).
//
// A backup file is the database (receipts included), gzipped, then encrypted
// with AES-256-GCM under a key made from BACKUP_PASSPHRASE with scrypt:
//   "BUDGETBK" | version (1 byte) | salt (16) | iv (12) | ciphertext | tag (16)
// The header is authenticated too. Restore with: npm run restore-backup
//
// server/.env (ENCRYPTION_KEY, BACKUP_PASSPHRASE) is NOT in the backup, on
// purpose: keep it in a password manager.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  accessSync,
  constants,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localParts, daysBetween } from './dates.js';

const MAGIC = Buffer.from('BUDGETBK');
const VERSION = 1;
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + 1 + SALT_LEN + IV_LEN;
// scrypt cost: ~0.1–0.3 s and 32 MB per backup or restore.
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSPHRASE_LENGTH = 12;
// Backups are named budget-YYYY-MM-DD-HHMM.db.gz.enc; only files like that are ever deleted.
const FILE_RE = /^budget-(\d{4}-\d{2}-\d{2})-(\d{4})\.db\.gz\.enc$/;
const STATUS_KEY = 'backup.status';
// How long without a good backup before the app raises an alert.
export const STALE_HOURS = 36;
// After a failed nightly backup, try again at most this often.
const RETRY_MINUTES = 60;

const deriveKey = (passphrase, salt) => scryptSync(passphrase, salt, 32, SCRYPT);

export function encryptBackup(plain, passphrase) {
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const header = Buffer.concat([MAGIC, Buffer.from([VERSION]), salt, iv]);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  cipher.setAAD(header);
  return Buffer.concat([header, cipher.update(gzipSync(plain)), cipher.final(), cipher.getAuthTag()]);
}

export function decryptBackup(data, passphrase) {
  if (data.length < HEADER_LEN + TAG_LEN || !data.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Not a budget backup file');
  }
  if (data[MAGIC.length] !== VERSION) throw new Error(`Unknown backup version ${data[MAGIC.length]}`);
  const header = data.subarray(0, HEADER_LEN);
  const salt = header.subarray(MAGIC.length + 1, MAGIC.length + 1 + SALT_LEN);
  const iv = header.subarray(MAGIC.length + 1 + SALT_LEN);
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  decipher.setAAD(header);
  decipher.setAuthTag(data.subarray(data.length - TAG_LEN));
  let zipped;
  try {
    zipped = Buffer.concat([decipher.update(data.subarray(HEADER_LEN, data.length - TAG_LEN)), decipher.final()]);
  } catch {
    throw new Error('Wrong passphrase, or the file is damaged');
  }
  return gunzipSync(zipped);
}

export function backupConfig(env = process.env) {
  return {
    dir: env.BACKUP_DIR || '',
    passphrase: env.BACKUP_PASSPHRASE || '',
    hour: clampInt(env.BACKUP_HOUR, 0, 23, 3),
    keepDaily: clampInt(env.BACKUP_KEEP_DAILY, 1, 365, 14),
    keepMonthly: clampInt(env.BACKUP_KEEP_MONTHLY, 0, 120, 12),
  };
}

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

// Why backups can't run, or null when they're set up.
export function setupProblem(cfg) {
  if (!cfg?.dir) return 'BACKUP_DIR is not set';
  if (!cfg.passphrase) return 'BACKUP_PASSPHRASE is not set in server/.env';
  if (cfg.passphrase.length < MIN_PASSPHRASE_LENGTH)
    return `BACKUP_PASSPHRASE must be at least ${MIN_PASSPHRASE_LENGTH} characters`;
  return null;
}

export function readStatus(db) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(STATUS_KEY);
  return row ? JSON.parse(row.value) : {};
}

function writeStatus(db, status) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(STATUS_KEY, JSON.stringify(status));
}

export function listBackups(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .map((name) => ({ name, m: FILE_RE.exec(name) }))
    .filter((f) => f.m)
    .map(({ name, m }) => ({ name, date: m[1], time: m[2], size: statSync(join(dir, name)).size }))
    .sort((a, b) => b.name.localeCompare(a.name)); // newest first
}

// Which backups to delete: keep the newest one from each of the last
// `keepDaily` days that have a backup, and the newest one from each of the
// last `keepMonthly` months.
export function pickExpired(files, { keepDaily, keepMonthly }) {
  const sorted = [...files].sort((a, b) => b.name.localeCompare(a.name));
  const keep = new Set();
  const days = new Set();
  const months = new Set();
  for (const f of sorted) {
    if (!days.has(f.date) && days.size < keepDaily) {
      days.add(f.date);
      keep.add(f.name);
    }
    const month = f.date.slice(0, 7);
    if (!months.has(month) && months.size < keepMonthly) {
      months.add(month);
      keep.add(f.name);
    }
  }
  return sorted.filter((f) => !keep.has(f.name));
}

// Make one backup now. Returns { file, size, deleted }.
export function runBackup(db, cfg, { now = new Date(), timezone = 'America/Denver' } = {}) {
  const problem = setupProblem(cfg);
  if (problem) throw new Error(problem);
  try {
    accessSync(cfg.dir, constants.W_OK);
  } catch {
    throw new Error(`Can't write to the backup folder (${cfg.dir}). Check that it exists and is shared with Docker.`);
  }
  const { date, hour, minute } = localParts(timezone, now);
  let name = `budget-${date}-${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}.db.gz.enc`;
  // Two backups in the same minute: bump the minute so neither is lost.
  for (let m = minute + 1; listBackups(cfg.dir).some((f) => f.name === name) && m < 60; m++) {
    name = `budget-${date}-${String(hour).padStart(2, '0')}${String(m).padStart(2, '0')}.db.gz.enc`;
  }

  // The unencrypted copy goes in the container's own temp folder, never in
  // the backup folder (which may be syncing to the cloud).
  const tmp = mkdtempSync(join(tmpdir(), 'budget-backup-'));
  let encrypted;
  try {
    const plainPath = join(tmp, 'budget.db');
    db.prepare('VACUUM INTO ?').run(plainPath);
    encrypted = encryptBackup(readFileSync(plainPath), cfg.passphrase);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  // Check it opens before trusting it.
  if (!decryptBackup(encrypted, cfg.passphrase).subarray(0, 16).equals(Buffer.from('SQLite format 3\0'))) {
    throw new Error('The backup did not check out; nothing was written');
  }

  const target = join(cfg.dir, name);
  const partial = `${target}.partial`;
  writeFileSync(partial, encrypted);
  renameSync(partial, target);

  const deleted = [];
  for (const f of pickExpired(listBackups(cfg.dir), cfg)) {
    if (f.name === name) continue;
    try {
      unlinkSync(join(cfg.dir, f.name));
      deleted.push(f.name);
    } catch {
      /* try again next time */
    }
  }
  return { file: name, size: encrypted.length, deleted };
}

// Runs a backup and records how it went, for the app's status and alerts.
export function backupAndRecord(db, cfg, { now = new Date(), timezone } = {}) {
  const prev = readStatus(db);
  const at = now.toISOString();
  try {
    const result = runBackup(db, cfg, { now, timezone });
    writeStatus(db, {
      ...prev,
      lastAttempt: at,
      lastSuccess: at,
      lastFile: result.file,
      lastSize: result.size,
      lastError: null,
    });
    return { ok: true, ...result };
  } catch (err) {
    writeStatus(db, { ...prev, lastAttempt: at, lastError: err.message });
    return { ok: false, error: err.message };
  }
}

// Called from the scheduled tick: one backup a night, at or after BACKUP_HOUR,
// with a retry each hour if it failed.
export function backupIfDue(db, cfg, { now = new Date(), timezone = 'America/Denver' } = {}) {
  if (setupProblem(cfg)) return null;
  const { date, hour } = localParts(timezone, now);
  if (hour < cfg.hour) return null;
  const status = readStatus(db);
  if (status.lastSuccess && localParts(timezone, new Date(status.lastSuccess)).date === date) return null;
  if (status.lastAttempt && now - new Date(status.lastAttempt) < RETRY_MINUTES * 60 * 1000) return null;
  return backupAndRecord(db, cfg, { now, timezone });
}

// What Settings shows.
export function backupStatus(db, cfg, { now = new Date() } = {}) {
  const status = readStatus(db);
  const problem = setupProblem(cfg);
  const files = cfg?.dir && !problem ? listBackups(cfg.dir) : [];
  const hoursSince = status.lastSuccess ? (now - new Date(status.lastSuccess)) / 3600000 : null;
  return {
    enabled: !problem,
    problem,
    hour: cfg?.hour ?? 3,
    keepDaily: cfg?.keepDaily,
    keepMonthly: cfg?.keepMonthly,
    lastSuccess: status.lastSuccess || null,
    lastAttempt: status.lastAttempt || null,
    lastError: status.lastError || null,
    lastFile: status.lastFile || null,
    lastSize: status.lastSize || null,
    count: files.length,
    totalSize: files.reduce((s, f) => s + f.size, 0),
    stale: !problem && (hoursSince == null ? Boolean(status.lastAttempt) : hoursSince > STALE_HOURS),
  };
}

// An alert when backups are set up but haven't worked for a while. One per
// stretch without a backup (keyed by the last good one).
export function backupAlerts(db, cfg, { now = new Date(), timezone = 'America/Denver' } = {}) {
  const s = backupStatus(db, cfg, { now });
  if (!s.stale) return [];
  const since = s.lastSuccess ? localParts(timezone, new Date(s.lastSuccess)).date : null;
  const days = since ? daysBetween(since, localParts(timezone, now).date) : null;
  return [
    {
      key: `backup-stale-${since ?? 'never'}`,
      kind: 'backup',
      title: since ? 'Backups have stopped' : "Backups aren't working",
      body: `${since ? `No backup in ${days} day${days === 1 ? '' : 's'}.` : 'No backup has worked yet.'}${s.lastError ? ` ${s.lastError}` : ''} Check Settings > Backups.`,
      url: '#/settings',
    },
  ];
}
