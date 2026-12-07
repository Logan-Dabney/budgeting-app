import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

// npm run demo is plain JavaScript, so the type check never sees it: run it for real.
test('npm run demo seeds a database and --clear empties it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'demo-script-'));
  const script = fileURLToPath(new URL('../../scripts/demo-data.js', import.meta.url));
  const env = { ...process.env, DEMO_MODE: 'true', DATABASE_PATH: join(dir, 'budget.db') };
  const run = (...args: string[]) => execFileSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
  const count = () => {
    const db = new DatabaseSync(env.DATABASE_PATH);
    try {
      return Number((db.prepare('SELECT COUNT(*) AS n FROM transactions').get() as { n: number }).n);
    } finally {
      db.close();
    }
  };
  try {
    assert.match(run(), /Demo data added: \d+ transactions/);
    assert.ok(count() > 0);
    assert.match(run('--clear'), /Demo data removed/);
    assert.equal(count(), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
