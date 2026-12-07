// Demo mode lives in domains/demo/: the database code has no demo statements,
// ids or values (and no check for them), so a real database is handled the same
// whatever its rows are called. Migration files are the exception: 0002 blanks
// the tokens demo seeding used to write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DB_DIR = join(import.meta.dirname, '../../src/db');

test('nothing under src/db/ (outside migrations/) mentions demo', () => {
  const files = readdirSync(DB_DIR, { recursive: true, encoding: 'utf8' }).filter(
    (f) => /\.(ts|js)$/.test(f) && !f.startsWith('migrations'),
  );
  assert.ok(files.length > 20, `expected the db files, found ${files.length}`);
  const mentions = files.filter((f) => /demo/i.test(readFileSync(join(DB_DIR, f), 'utf8')));
  assert.deepEqual(mentions, []);
});
