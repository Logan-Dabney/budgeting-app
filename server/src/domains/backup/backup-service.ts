// Automatic, encrypted, rotated backups of the database to a folder that should
// live off the server (a OneDrive folder, another drive, a NAS share).
//
// A backup file is the database (receipts included), gzipped, then encrypted
// with AES-256-GCM under a key made from BACKUP_PASSPHRASE with scrypt:
//   "BUDGETBK" | version (1 byte) | salt (16) | iv (12) | ciphertext | tag (16)
// The header is authenticated too. Restore with: npm run restore-backup
//
// ENCRYPTION_KEY (in server/.env) is NOT in the backup, on purpose. A passphrase saved in the app
// is, but encrypted with that key and inside the file it opens, so it can't be got back from a
// backup either: keep both in a password manager.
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
import { MIN_BACKUP_PASSPHRASE_LENGTH } from '../../config/constants.ts';
import { daysBetween } from '../../utils/dates.ts';
import { errorMessage } from '../../utils/http-errors.ts';
import type { IBackupStatusStore } from '../../db/interfaces/backup-status-store.ts';
import type { ILogService } from '../logging/interfaces/log-service.ts';
import type { IBackupService } from './interfaces/backup-service.ts';
import type {
  BackupSettings,
  BackupResult,
  BackupOutcome,
  BackupStatus,
  BackupAlert,
  BackupFile,
  SavedBackupStatus,
} from './types/backup.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';

const MAGIC = Buffer.from('BUDGETBK');
const VERSION = 1;
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + 1 + SALT_LEN + IV_LEN;
// scrypt cost: ~0.1–0.3 s and 32 MB per backup or restore.
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
// Backups are named budget-YYYY-MM-DD-HHMM.db.gz.enc; only files like that are ever deleted.
const FILE_RE = /^budget-(\d{4}-\d{2}-\d{2})-(\d{4})\.db\.gz\.enc$/;
// How long without a good backup before the app raises an alert.
export const STALE_HOURS = 36;
// After a failed nightly backup, try again at most this often.
const RETRY_MINUTES = 60;

const deriveKey = (passphrase: string, salt: Buffer): Buffer => scryptSync(passphrase, salt, 32, SCRYPT);

export function encryptBackup(plain: Buffer, passphrase: string): Buffer {
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const header = Buffer.concat([MAGIC, Buffer.from([VERSION]), salt, iv]);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  cipher.setAAD(header);
  return Buffer.concat([header, cipher.update(gzipSync(plain)), cipher.final(), cipher.getAuthTag()]);
}

/** The passphrase doesn't open the backup (a damaged file looks the same). */
export class WrongPassphraseError extends Error {
  constructor() {
    super('Wrong passphrase, or the file is damaged');
  }
}

export function decryptBackup(data: Buffer, passphrase: string): Buffer {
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
  let zipped: Buffer;
  try {
    zipped = Buffer.concat([decipher.update(data.subarray(HEADER_LEN, data.length - TAG_LEN)), decipher.final()]);
  } catch {
    throw new WrongPassphraseError();
  }
  return gunzipSync(zipped);
}

// Why backups can't run, or null when they're set up.
export function setupProblem(cfg: BackupSettings | undefined): string | null {
  if (!cfg?.dir) return 'the backup folder (BACKUP_DIR) is not set';
  if (!cfg.passphrase) return 'no passphrase is set';
  if (cfg.passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH)
    return `the passphrase must be at least ${MIN_BACKUP_PASSPHRASE_LENGTH} characters`;
  return null;
}

export function listBackups(dir: string): BackupFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .flatMap((name) => {
      const m = FILE_RE.exec(name);
      return m ? [{ name, date: m[1], time: m[2], size: statSync(join(dir, name)).size }] : [];
    })
    .sort((a, b) => b.name.localeCompare(a.name)); // newest first
}

// Which backups to delete: keep the newest one from each of the last
// `keepDaily` days that have a backup, and the newest one from each of the
// last `keepMonthly` months.
export function pickExpired<F extends Pick<BackupFile, 'name' | 'date'>>(
  files: F[],
  { keepDaily, keepMonthly }: { keepDaily?: number; keepMonthly?: number },
): F[] {
  const sorted = [...files].sort((a, b) => b.name.localeCompare(a.name));
  const keep = new Set<string>();
  const days = new Set<string>();
  const months = new Set<string>();
  // A count that isn't set keeps none, as comparing with undefined did.
  for (const f of sorted) {
    if (!days.has(f.date) && keepDaily !== undefined && days.size < keepDaily) {
      days.add(f.date);
      keep.add(f.name);
    }
    const month = f.date.slice(0, 7);
    if (!months.has(month) && keepMonthly !== undefined && months.size < keepMonthly) {
      months.add(month);
      keep.add(f.name);
    }
  }
  return sorted.filter((f) => !keep.has(f.name));
}

export class BackupService implements IBackupService {
  #backupStatusStore: IBackupStatusStore;
  #snapshot: (path: string) => void;
  #logService: ILogService;
  #dateService: IReadonlyDateService;

  constructor({
    backupStatusStore,
    snapshot,
    logService,
    dateService,
  }: {
    backupStatusStore: IBackupStatusStore;
    /** Copies the whole database to a new file at `path` (snapshot() in db/connection.ts). */
    snapshot: (path: string) => void;
    logService: ILogService;
    dateService: IReadonlyDateService;
  }) {
    this.#backupStatusStore = backupStatusStore;
    this.#snapshot = snapshot;
    this.#logService = logService;
    this.#dateService = dateService;
  }

  getSavedBackupStatus(): SavedBackupStatus {
    const saved = this.#backupStatusStore.getBackupStatus();
    return saved ? JSON.parse(saved) : {};
  }

  #writeStatus(status: SavedBackupStatus): void {
    this.#backupStatusStore.setBackupStatus(JSON.stringify(status));
  }

  // Make one backup now. Returns { file, size, deleted }.
  runBackup(cfg: BackupSettings): BackupResult {
    return this.#writeBackup(cfg, this.#dateService.getNow());
  }

  // `now` is read once for each backup, so its name, its record and whether it was due agree
  // even when midnight passes halfway.
  #writeBackup(cfg: BackupSettings, now: Date): BackupResult {
    const problem = setupProblem(cfg);
    if (problem) throw new Error(problem);
    // No problem means both are set.
    const dir = cfg.dir!;
    const passphrase = cfg.passphrase!;
    try {
      accessSync(dir, constants.W_OK);
    } catch {
      throw new Error(`Can't write to the backup folder (${dir}). Check that it exists and is shared with Docker.`);
    }
    const { date, hour, minute } = this.#dateService.getLocalParts(now);
    let name = `budget-${date}-${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}.db.gz.enc`;
    // Two backups in the same minute: bump the minute so neither is lost.
    for (let m = minute + 1; listBackups(dir).some((f) => f.name === name) && m < 60; m++) {
      name = `budget-${date}-${String(hour).padStart(2, '0')}${String(m).padStart(2, '0')}.db.gz.enc`;
    }

    // The unencrypted copy goes in the container's own temp folder, never in
    // the backup folder (which may be syncing to the cloud).
    const tmp = mkdtempSync(join(tmpdir(), 'budget-backup-'));
    let encrypted: Buffer;
    try {
      const plainPath = join(tmp, 'budget.db');
      this.#snapshot(plainPath);
      encrypted = encryptBackup(readFileSync(plainPath), passphrase);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    // Check it opens before trusting it.
    if (!decryptBackup(encrypted, passphrase).subarray(0, 16).equals(Buffer.from('SQLite format 3\0'))) {
      throw new Error('The backup did not check out; nothing was written');
    }

    const target = join(dir, name);
    const partial = `${target}.partial`;
    writeFileSync(partial, encrypted);
    renameSync(partial, target);

    const deleted: string[] = [];
    for (const f of pickExpired(listBackups(dir), cfg)) {
      if (f.name === name) continue;
      try {
        unlinkSync(join(dir, f.name));
        deleted.push(f.name);
      } catch (err) {
        // Tried again next time.
        this.#logService.logWarning(`An old backup couldn't be deleted: ${errorMessage(err)}`);
      }
    }
    return { file: name, size: encrypted.length, deleted };
  }

  // Runs a backup and records how it went, for the app's status and alerts.
  runBackupAndRecord(cfg: BackupSettings): BackupOutcome {
    return this.#writeAndRecord(cfg, this.#dateService.getNow());
  }

  #writeAndRecord(cfg: BackupSettings, now: Date): BackupOutcome {
    const prev = this.getSavedBackupStatus();
    const at = now.toISOString();
    try {
      const result = this.#writeBackup(cfg, now);
      this.#writeStatus({
        ...prev,
        lastAttempt: at,
        lastSuccess: at,
        lastFile: result.file,
        lastSize: result.size,
        lastError: null,
      });
      return { ok: true as const, ...result };
    } catch (err) {
      this.#logService.logError('Backup failed', err);
      this.#writeStatus({ ...prev, lastAttempt: at, lastError: errorMessage(err) });
      return { ok: false as const, error: errorMessage(err) };
    }
  }

  // Called from the scheduled tick: one backup a night, at or after BACKUP_HOUR,
  // with a retry each hour if it failed.
  runBackupIfDue(cfg: BackupSettings): BackupOutcome | null {
    if (setupProblem(cfg)) return null;
    const now = this.#dateService.getNow();
    const { date, hour } = this.#dateService.getLocalParts(now);
    // No hour set never waits, as comparing with undefined didn't.
    if (cfg.hour !== undefined && hour < cfg.hour) return null;
    const status = this.getSavedBackupStatus();
    if (status.lastSuccess && this.#dateService.getLocalParts(new Date(status.lastSuccess)).date === date) return null;
    if (status.lastAttempt && now.getTime() - new Date(status.lastAttempt).getTime() < RETRY_MINUTES * 60 * 1000)
      return null;
    return this.#writeAndRecord(cfg, now);
  }

  // What Settings shows.
  getBackupStatus(cfg: BackupSettings | undefined): BackupStatus {
    const status = this.getSavedBackupStatus();
    const problem = setupProblem(cfg);
    const files = cfg?.dir && !problem ? listBackups(cfg.dir) : [];
    const hoursSince = status.lastSuccess
      ? (this.#dateService.getNow().getTime() - new Date(status.lastSuccess).getTime()) / 3600000
      : null;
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
  getBackupAlerts(cfg: BackupSettings | undefined): BackupAlert[] {
    const s = this.getBackupStatus(cfg);
    if (!s.stale) return [];
    const since = s.lastSuccess ? this.#dateService.getLocalParts(new Date(s.lastSuccess)).date : null;
    const days = since ? daysBetween(since, this.#dateService.getLocalParts().date) : null;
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
}
