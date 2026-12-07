// The tables, columns, keys, indexes and view a database ends up with, checked
// against a snapshot recorded before the database code was split into src/db/.
// A new database and an upgraded old one must both match it, so moving code
// around can't quietly change what's on disk. When a change to the schema is
// meant, update test/db/fixtures/schema-snapshot.json in the same PR.
//
// The "old" database is the old code's SCHEMA (legacy.ts) without the columns
// it added later, as the first release made it. migrations.test.ts checks the
// other old shapes and that their rows are kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../src/db/index.ts';
import { SCHEMA } from '../../src/db/legacy.ts';

const snapshot = JSON.parse(readFileSync(new URL('./fixtures/schema-snapshot.json', import.meta.url), 'utf8'));

export function describeSchema(db: DatabaseSync) {
  const byName = (a: { name: unknown }, b: { name: unknown }) => {
    const [x, y] = [String(a.name), String(b.name)];
    return x < y ? -1 : x > y ? 1 : 0;
  };
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((r) => String(r.name));
  const schema: Record<string, unknown> = {};
  for (const table of tables) {
    schema[table] = {
      // The whole definition, so CHECK, UNIQUE, COLLATE and the like are compared too.
      sql: db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)?.sql,
      // Sorted by name: columns added to an old database land at the end.
      columns: db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((c) => ({ name: c.name, type: c.type, notnull: c.notnull, default: c.dflt_value, pk: c.pk }))
        .sort(byName),
      foreignKeys: db
        .prepare(`PRAGMA foreign_key_list(${table})`)
        .all()
        .map((f) => `${f.from} -> ${f.table}(${f.to}) on delete ${f.on_delete} on update ${f.on_update}`)
        .sort(),
      // Includes the indexes SQLite makes itself for UNIQUE and primary keys.
      indexes: db
        .prepare(`PRAGMA index_list(${table})`)
        .all()
        .map((i) => `${i.name} unique=${i.unique} origin=${i.origin}`)
        .sort(),
    };
  }
  const objects = (type: string) =>
    db
      .prepare('SELECT name, sql FROM sqlite_master WHERE type = ? AND sql IS NOT NULL ORDER BY name')
      .all(type)
      .map((r) => ({ name: r.name, sql: r.sql }));
  return {
    userVersion: db.prepare('PRAGMA user_version').get()?.user_version,
    tables: schema,
    indexes: objects('index'),
    views: objects('view'),
    triggers: objects('trigger'),
  };
}

test('a new database matches the schema snapshot', () => {
  const db = openDatabase(':memory:');
  assert.deepEqual(describeSchema(db), snapshot);
});

test('an old database is brought up to the schema snapshot', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'budget-snapshot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'budget.db');

  // Make an old database: the first release's tables, no view, no migrations run.
  const old = new DatabaseSync(path);
  old.exec(SCHEMA);
  old.close();

  const db = openDatabase(path);
  assert.deepEqual(describeSchema(db), snapshot);
  db.close();
});
