// Brings the database's tables up to date from the numbered SQL files in
// migrations/ (0001_baseline.sql, 0002_<name>.sql, ...). The schema_migrations
// table records each file that has run, with a checksum of its text. On every
// start only the files after the newest recorded one run, in order, each in its
// own transaction. A file that has run is never edited: if its checksum no
// longer matches, the server refuses to start. See CONTRIBUTING.md, "Changing
// the database".
//
// A database made before these files (no schema_migrations table, but the app's
// tables are there) is first upgraded the old way (legacy.ts), checked against
// what 0001 makes, and then 0001 is recorded for it without running.
//
// PRAGMA user_version is no longer read. 0001 sets it to 1, the count the old
// code kept, so an older release opening the database runs nothing.
import type { DatabaseSync } from 'node:sqlite';
import { DatabaseSync as Database } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { changeSchema, transaction, PartlyAppliedError } from './connection.ts';
import { upgradeLegacyDatabase } from './legacy.ts';
import { dropViews } from './schema.ts';

export const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));

export interface Migration {
  version: number;
  name: string;
  sql: string;
  checksum: string;
}

const FILE_NAME = /^(\d{4})_([a-z0-9_]+)\.sql$/;

// The files in dir, by version. Versions must run 1, 2, 3... with no gaps or
// repeats, so two branches that took the same number can't both slip in.
export function readMigrations(dir: string = MIGRATIONS_DIR): Migration[] {
  const migrations = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .map((file) => {
      const match = FILE_NAME.exec(file);
      if (!match) throw new Error(`Migration file ${file} must be named like 0002_add_notes.sql`);
      const sql = readFileSync(join(dir, file), 'utf8');
      // Each file runs inside a transaction the runner opens; one of its own
      // would commit part of the file without recording it.
      if (/(^|;)\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i.test(stripComments(sql))) {
        throw new Error(`Migration file ${file} must not begin, commit or roll back a transaction itself`);
      }
      return { version: Number(match[1]), name: match[2], sql, checksum: checksum(sql) };
    })
    .sort((a, b) => a.version - b.version);
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) {
      throw new Error(`Migration files must be numbered 0001, 0002, ... without gaps or repeats: found ${fileName(m)}`);
    }
  });
  return migrations;
}

// sha256 of the text, with Windows line endings and a byte order mark taken
// out, so a checkout on another system doesn't count as an edit.
function checksum(sql: string): string {
  const text = sql.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  return createHash('sha256').update(text).digest('hex');
}

const fileName = (m: { version: number; name: string }) => `${String(m.version).padStart(4, '0')}_${m.name}.sql`;

const CREATE_RECORD = `CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,    -- the file's number
  name TEXT NOT NULL,             -- the rest of its name, without .sql
  checksum TEXT NOT NULL,         -- sha256 of its text (see migrate.ts)
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
)`;

export function runMigrations(db: DatabaseSync, dir: string = MIGRATIONS_DIR): void {
  const migrations = readMigrations(dir);
  if (!hasTable(db, 'schema_migrations')) {
    if (appTables(db).length) adoptLegacyDatabase(db, migrations);
    else db.exec(CREATE_RECORD);
  }

  const applied = db
    .prepare('SELECT version, name, checksum FROM schema_migrations ORDER BY version')
    .all()
    .map((r) => ({ version: Number(r.version), name: String(r.name), checksum: String(r.checksum) }));
  for (const done of applied) {
    const file = migrations[done.version - 1];
    if (!file || file.name !== done.name) {
      throw new Error(
        `The database has had update ${fileName(done)}, which this version of the app doesn't have. ` +
          'It was probably made by a newer version: run that version, or restore a backup.',
      );
    }
    if (file.checksum !== done.checksum) {
      throw new Error(
        `Migration ${fileName(done)} was changed after it ran on this database. ` +
          'Put the file back as it was and make the change in a new file at the end.',
      );
    }
  }

  const newest = applied.length ? applied[applied.length - 1].version : 0;
  if (applied.length !== newest) throw new Error('schema_migrations has gaps: the database was changed by hand');
  const record = db.prepare('INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)');
  for (const m of migrations.slice(newest)) {
    try {
      changeSchema(db, fileName(m), () => {
        dropViews(db);
        db.exec(m.sql);
        // Checked before recording it, so a file that committed part of itself
        // is never marked as done.
        if (!db.isTransaction) {
          throw new PartlyAppliedError(`${fileName(m)} ended the transaction itself, so it may be partly applied`);
        }
        record.run(m.version, m.name, m.checksum);
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof PartlyAppliedError) {
        throw new Error(`Database update ${fileName(m)} failed: ${message}. Restore the backup.`, { cause: err });
      }
      throw new Error(`Database update ${fileName(m)} failed and was undone: ${message}`, { cause: err });
    }
  }
}

function hasTable(db: DatabaseSync, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function appTables(db: DatabaseSync): string[] {
  return db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'",
    )
    .all()
    .map((r) => String(r.name));
}

// A database from before the SQL files: upgrade it the old way, check it now
// has exactly the schema 0001 makes, then record 0001 as run. If the check
// fails nothing is recorded, and the server doesn't start.
function adoptLegacyDatabase(db: DatabaseSync, migrations: Migration[]): void {
  const baseline = migrations[0];
  if (!baseline) throw new Error('migrations/0001_baseline.sql is missing');
  upgradeLegacyDatabase(db);

  const scratch = new Database(':memory:');
  let expected;
  try {
    scratch.exec(baseline.sql);
    expected = describeSchema(scratch);
  } finally {
    scratch.close();
  }
  const differences = compareSchemas(expected, describeSchema(db));
  if (differences.length) {
    throw new Error(
      `This database was made before ${fileName(baseline)}, and after the old upgrade its tables still differ ` +
        `from what that file makes, so it can't be brought up to date safely: ${differences.join('; ')}`,
    );
  }
  transaction(db, () => {
    db.exec(CREATE_RECORD);
    db.prepare('INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)').run(
      baseline.version,
      baseline.name,
      baseline.checksum,
    );
  });
}

type Schema = Record<string, unknown>;

// What the tables, indexes and triggers are, written so that differences that
// don't matter don't count: comments, spacing, quotes around names, and the
// order of columns (a column added to an old database lands at the end). Views
// are left out: they are made again after the migrations (createViews).
export function describeSchema(db: DatabaseSync): Schema {
  const schema: Schema = {};
  const objects = db
    .prepare(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type IN ('table', 'index', 'trigger') " +
        "AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations' ORDER BY name",
    )
    .all();
  for (const o of objects) {
    const name = String(o.name);
    if (o.type === 'table') {
      schema[`table ${name}`] = {
        definitions: tableDefinitions(String(o.sql)),
        columns: db
          .prepare(`PRAGMA table_info("${name}")`)
          .all()
          .map((c) => `${c.name} ${c.type} notnull=${c.notnull} default=${c.dflt_value} pk=${c.pk}`)
          .sort(),
        foreignKeys: db
          .prepare(`PRAGMA foreign_key_list("${name}")`)
          .all()
          .map((f) => `${f.from} -> ${f.table}(${f.to}) on delete ${f.on_delete} on update ${f.on_update}`)
          .sort(),
        indexes: db
          .prepare(`PRAGMA index_list("${name}")`)
          .all()
          .map((i) => {
            const cols = db
              .prepare(`PRAGMA index_info("${String(i.name)}")`)
              .all()
              .map((c) => c.name)
              .join(', ');
            const own = String(i.name).startsWith('sqlite_autoindex_') ? 'auto' : String(i.name);
            return `${own} (${cols}) unique=${i.unique} origin=${i.origin} partial=${i.partial}`;
          })
          .sort(),
      };
    } else if (o.sql !== null) {
      schema[`${String(o.type)} ${name}`] = `on ${String(o.tbl_name)}: ${normalize(String(o.sql))}`;
    }
  }
  return schema;
}

function compareSchemas(expected: Schema, actual: Schema): string[] {
  const names = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
  const differences: string[] = [];
  for (const name of names) {
    if (!(name in actual)) differences.push(`${name} is missing`);
    else if (!(name in expected)) differences.push(`${name} shouldn't be there`);
    else if (JSON.stringify(expected[name]) !== JSON.stringify(actual[name])) {
      differences.push(`${name} is different (${describeDifference(expected[name], actual[name])})`);
    }
  }
  return differences;
}

// For a table, what it lacks and has extra; for an index or trigger, both definitions.
function describeDifference(expected: unknown, actual: unknown): string {
  if (typeof expected === 'string') return `expected ${expected}, found ${String(actual)}`;
  const want = expected as Record<string, string[]>;
  const have = actual as Record<string, string[]>;
  const notes: string[] = [];
  for (const key of Object.keys(want)) {
    const lacks = want[key].filter((x) => !have[key].includes(x));
    const extra = have[key].filter((x) => !want[key].includes(x));
    if (lacks.length) notes.push(`${key} lacks ${lacks.join(', ')}`);
    if (extra.length) notes.push(`${key} has extra ${extra.join(', ')}`);
  }
  return notes.join('; ') || 'in order only';
}

// The parts of CREATE TABLE between its outer brackets (columns and
// constraints), each normalized, sorted; then anything after them.
function tableDefinitions(sql: string): string[] {
  const text = stripComments(sql);
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = open + 1;
  for (let i = open + 1; i < close; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start, close));
  const after = normalize(text.slice(close + 1));
  return [...parts.map(normalize).sort(), ...(after ? [`after: ${after}`] : [])];
}

function normalize(sql: string): string {
  return stripComments(sql)
    .replace(/"(\w+)"/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/\s*([(),])\s*/g, '$1')
    .trim();
}

// Takes out -- comments, leaving quoted text alone.
function stripComments(sql: string): string {
  let out = '';
  let quote = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    out += ch;
  }
  return out;
}
