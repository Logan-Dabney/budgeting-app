import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encryptBackup } from '../../src/domains/backup/backup-service.ts';

const SCRIPT = join(import.meta.dirname, '../../scripts/restore-backup.js');

function setUp(t: { after: (fn: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), 'restore-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const backup = join(dir, 'budget.db.gz.enc');
  writeFileSync(backup, encryptBackup(Buffer.from('the database'), 'the right passphrase'));
  const output = join(dir, 'out.db');
  const restore = (envPassphrase: string, typed: string, input = backup) =>
    spawnSync(process.execPath, [SCRIPT, input, output], {
      cwd: dir, // no .env here
      env: { ...process.env, BACKUP_PASSPHRASE: envPassphrase },
      input: typed,
      encoding: 'utf8',
      timeout: 20_000,
    });
  return { dir, output, restore };
}

test('it asks for the passphrase when the one in .env does not fit', (t) => {
  const { output, restore } = setUp(t);
  const run = restore('an older passphrase', 'the right passphrase\n');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(output, 'utf8'), 'the database');
});

test('with no answer, or a file that is not a backup, it stops with the reason', (t) => {
  const { dir, output, restore } = setUp(t);
  const noAnswer = restore('an older passphrase', '');
  assert.equal(noAnswer.status, 1);
  assert.match(noAnswer.stderr, /Couldn't restore: no passphrase was entered/);
  const other = join(dir, 'notes.txt');
  writeFileSync(other, 'x'.repeat(200));
  const notBackup = restore('an older passphrase', '', other);
  assert.equal(notBackup.status, 1);
  assert.match(notBackup.stderr, /Couldn't restore: Not a budget backup file/);
  assert.doesNotMatch(notBackup.stdout, /passphrase:/i);
  assert.equal(existsSync(output), false);
});
