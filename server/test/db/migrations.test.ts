// The SQL migration files (src/db/migrations/, run by migrate.ts): a new
// database, databases made by the old code (legacy.ts), restarts, a later file,
// and the guards (an edited file, a failing file, an old database that doesn't
// match 0001).
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../src/db/index.ts';
import { MIGRATIONS_DIR, readMigrations, runMigrations } from '../../src/db/migrate.ts';
import { SCHEMA, addMissingColumns, upgradeLegacyDatabase } from '../../src/db/legacy.ts';
import { buildTestWiring } from '../wiring.ts';

// The app's own files, and the numbers a test's extra files take after them.
const APP = readMigrations().map(({ version, name, checksum }) => ({ version, name, checksum }));
const APP_VERSIONS = APP.map((m) => m.version);
const NEXT = APP.length + 1;
const next = (name: string, after = 0) => `${String(NEXT + after).padStart(4, '0')}_${name}.sql`;
const named = (file: string, rest: string) => new RegExp(`${file.replace('.', '\\.')}${rest}`);

function tempDir(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'budget-migrate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A folder of migration files: the real ones, plus extra files by name.
function migrationsDir(t: TestContext, extra: Record<string, string> = {}) {
  const dir = tempDir(t);
  for (const m of readMigrations()) {
    const file = `${String(m.version).padStart(4, '0')}_${m.name}.sql`;
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
  for (const [file, sql] of Object.entries(extra)) writeFileSync(join(dir, file), sql);
  return dir;
}

// Every table's rows, by table, each row with its columns in name order (an
// old database can have its columns in another order).
function allRows(db: DatabaseSync) {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((r) => String(r.name));
  const out: Record<string, unknown[]> = {};
  for (const table of tables) {
    out[table] = db
      .prepare(`SELECT * FROM "${table}" ORDER BY rowid`)
      .all()
      .map((row) => Object.fromEntries(Object.entries(row).sort(([a], [b]) => (a < b ? -1 : 1))));
  }
  return out;
}

// Tables, indexes, views and triggers exactly as SQLite stores them.
function storedSchema(db: DatabaseSync) {
  return db
    .prepare('SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name')
    .all()
    .map((r) => ({ ...r }));
}

const applied = (db: DatabaseSync) =>
  db
    .prepare('SELECT version, name, checksum FROM schema_migrations ORDER BY version')
    .all()
    .map((r) => ({ ...r }));

const userVersion = (db: DatabaseSync) => db.prepare('PRAGMA user_version').get()?.user_version;

const fundRef = (db: DatabaseSync, table: string) =>
  db
    .prepare(`PRAGMA foreign_key_list(${table})`)
    .all()
    .find((f) => f.from === 'fund_id');

const freshSchema = () => {
  const db = openDatabase(':memory:');
  const schema = storedSchema(db);
  db.close();
  return schema;
};

// Rows an old database might hold. withFunds: the fund columns are there.
function addRows(db: DatabaseSync, { withFunds }: { withFunds: boolean }) {
  db.exec('PRAGMA foreign_keys = OFF'); // for the link that's already broken
  db.exec(`INSERT INTO categories (id, name, kind) VALUES (1, 'Groceries', 'expense');
    INSERT INTO goals (name, is_emergency_fund) VALUES ('Emergency fund', 1);
    INSERT INTO items (item_id, access_token_enc, created_at) VALUES ('i', 'x', '2026-09-01 02:30:00');
    INSERT INTO accounts (account_id, item_id, name) VALUES ('a', 'i', 'Checking');
    INSERT INTO funds (id, name) VALUES (1, 'Car');
    INSERT INTO transaction_splits (transaction_id, amount) VALUES ('t1', 80);
    INSERT INTO tax_tags (transaction_id, tag) VALUES ('t1', 'medical');
    INSERT INTO receipts (transaction_id, mime, bytes, data) VALUES ('t1', 'image/jpeg', 1, x'00');
    INSERT INTO rules (pattern, category_id) VALUES ('SAFEWAY', 1);
    -- A link that was already broken before the update must not stop it.
    INSERT INTO tax_tags (transaction_id, tag) VALUES ('gone', 'medical');`);
  if (withFunds) {
    db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount, category_id, fund_id)
        VALUES ('t1', 'a', '2026-11-01', 'Oil change', 80, 1, 1), ('t2', 'a', '2026-11-02', 'Old', 5, 1, 99);
      INSERT INTO transactions (transaction_id, account_id, date, name, amount, category_id, pending)
        VALUES ('t3', 'a', '2026-11-03', 'Not posted yet', 6, 1, 1);
      UPDATE transaction_splits SET fund_id = 1;`);
  } else {
    db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount, category_id)
      VALUES ('t1', 'a', '2026-11-01', 'Oil change', 80, 1), ('t2', 'a', '2026-11-02', 'Old', 5, 1);
      INSERT INTO transactions (transaction_id, account_id, date, name, amount, category_id, pending)
      VALUES ('t3', 'a', '2026-11-03', 'Not posted yet', 6, 1, 1)`);
  }
}

// The three kinds of database the old code left behind.
const LEGACY = {
  // The first release: today's old SCHEMA without the columns added later.
  firstRelease(path: string) {
    const db = new DatabaseSync(path);
    db.exec(SCHEMA);
    addRows(db, { withFunds: false });
    db.close();
  },
  // 1.0.0: the added columns are there, but fund_id has no foreign key yet.
  version0(path: string) {
    const db = new DatabaseSync(path);
    db.exec(SCHEMA);
    addMissingColumns(db);
    addRows(db, { withFunds: true });
    db.close();
  },
  // The last release before the SQL files: migration 1 has run.
  version1(path: string) {
    const db = new DatabaseSync(path);
    db.exec('PRAGMA foreign_keys = ON');
    upgradeLegacyDatabase(db);
    addRows(db, { withFunds: true });
    db.exec('UPDATE transactions SET fund_id = NULL WHERE fund_id = 99');
    db.close();
  },
};

test('a new database runs every file and records it', () => {
  const db = openDatabase(':memory:');
  assert.deepEqual(applied(db), APP);
  assert.equal(userVersion(db), 1);
  for (const table of ['transactions', 'transaction_splits', 'rules']) {
    assert.equal(fundRef(db, table)?.table, 'funds');
    assert.equal(fundRef(db, table)?.on_delete, 'SET NULL');
  }
});

for (const [kind, make] of Object.entries(LEGACY)) {
  test(`an old database (${kind}) gets the same schema as a new one and keeps its rows`, (t) => {
    const path = join(tempDir(t), 'budget.db');
    make(path);
    const raw = new DatabaseSync(path);
    const before = allRows(raw);
    raw.close();

    const db = openDatabase(path);
    assert.deepEqual(storedSchema(db), freshSchema());
    assert.deepEqual(applied(db), APP);
    assert.equal(userVersion(db), 1);

    const after = allRows(db);
    delete after.schema_migrations;
    const expected = structuredClone(before);
    // 0003 adds hidden to every transaction, not set, and an empty transaction_notes table;
    // 0004 adds rollover_since to categories (off); 0005 adds import_source to transactions and
    // import_column_map to accounts; 0007 adds deleted_at to receipts; 0008 adds app_config; 0009 adds the
    // SimpleFIN tables, provider to items ('plaid') and institution_name to accounts; all empty:
    // check them, then compare the columns and tables the database had.
    assert.deepEqual(after.transaction_notes, []);
    delete after.transaction_notes;
    assert.deepEqual(after.app_config, []);
    delete after.app_config;
    assert.deepEqual([after.simplefin_links, after.simplefin_accounts, after.simplefin_pending_pairs], [[], [], []]);
    delete after.simplefin_pending_pairs;
    // 0010 adds two more.
    assert.deepEqual([after.simplefin_held_accounts, after.simplefin_moved_transactions], [[], []]);
    delete after.simplefin_held_accounts;
    delete after.simplefin_moved_transactions;
    delete after.simplefin_links;
    delete after.simplefin_accounts;
    // 0011 adds the owner to a new people table; the tables it rebuilds are empty here.
    assert.deepEqual(
      after.people.map((row) => (row as { name: string }).name),
      ['Owner'],
    );
    delete after.people;
    // 0012 adds added_at to accounts: when the connection was made.
    // 0013 adds an empty paybacks table and two columns to transaction_splits: no part is owed.
    assert.deepEqual(after.paybacks, []);
    delete after.paybacks;
    // 0016 adds three empty tables.
    assert.deepEqual([after.shared_costs, after.settle_ups, after.usual_splits], [[], [], []]);
    delete after.shared_costs;
    delete after.settle_ups;
    delete after.usual_splits;
    delete after.skipped_accounts;
    // 0014 adds checked_category_id to transactions: its category, as posted ones already here count as checked.
    after.transactions = after.transactions.map((row) => {
      const { checked_category_id: checked, ...rest } = row as Record<string, unknown>;
      assert.equal(checked, rest.pending ? null : rest.category_id);
      return rest;
    });
    // 0017 makes no account private. 0015 adds whose an account is (everyone's), who linked a bank and who added an account (the owner).
    const added: Record<string, Record<string, unknown>> = {
      transactions: { hidden: 0, import_source: null, stays_shared: 0 },
      items: { provider: 'plaid', linked_by: 1, new_accounts_private: 0 },
      accounts: {
        import_column_map: null,
        institution_name: null,
        added_at: '2026-09-01 02:30:00',
        person_id: null,
        added_by: 1,
        private_from: null,
      },
      categories: { rollover_since: null },
      receipts: { deleted_at: null },
      transaction_splits: { owed_by: null, owed_closed_on: null },
    };
    for (const [table, columns] of Object.entries(added)) {
      after[table] = after[table].map((row) => {
        for (const [column, value] of Object.entries(columns)) {
          assert.equal((row as Record<string, unknown>)[column], value, `${table}.${column}`);
        }
        return Object.fromEntries(Object.entries(row as object).filter(([column]) => !(column in columns)));
      });
    }
    if (kind === 'firstRelease') {
      // The old upgrade added the later columns, empty (none of these tables has
      // a row whose new column has a default): compare the columns the rows had.
      for (const [table, rows] of Object.entries(after)) {
        after[table] = rows.map((row, n) => {
          const had = Object.keys((before[table][n] ?? {}) as object);
          for (const [column, value] of Object.entries(row as object)) {
            if (!had.includes(column)) assert.equal(value, null, `${table}.${column}`);
          }
          return Object.fromEntries(Object.entries(row as object).filter(([column]) => had.includes(column)));
        });
      }
    }
    if (kind === 'version0') {
      // Migration 1 clears a fund_id pointing at a fund that's gone; nothing else changes.
      expected.transactions = expected.transactions.map((r) =>
        (r as { fund_id: number }).fund_id === 99 ? { ...(r as object), fund_id: null } : r,
      );
    }
    assert.deepEqual(after, expected);

    // Only the link that was broken beforehand is still broken.
    assert.deepEqual(
      db
        .prepare('PRAGMA foreign_key_check')
        .all()
        .map((r) => r.table),
      ['tax_tags'],
    );
    db.close();
  });
}

test('after the upgrade, the fund foreign keys work on an old database', (t) => {
  const path = join(tempDir(t), 'budget.db');
  LEGACY.version0(path);
  const db = openDatabase(path);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transaction_lines').get()?.n, 3);
  db.exec("DELETE FROM tax_tags WHERE transaction_id = 'gone'");
  // Deleting the fund clears it everywhere through the foreign key.
  buildTestWiring(db).services.fundService.deleteFund(1);
  assert.equal(db.prepare("SELECT fund_id FROM transactions WHERE transaction_id = 't1'").get()?.fund_id, null);
  assert.equal(db.prepare('SELECT fund_id FROM transaction_splits').get()?.fund_id, null);
  assert.equal(db.prepare('SELECT fund_id FROM rules').get()?.fund_id, null);
  // And deleting a transaction still removes its tax tag and receipt.
  db.exec("DELETE FROM transactions WHERE transaction_id = 't1'");
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tax_tags').get()?.n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM receipts').get()?.n, 0);
  db.close();
});

for (const kind of ['new', 'version1'] as const) {
  test(`starting again changes nothing (${kind} database)`, (t) => {
    const path = join(tempDir(t), 'budget.db');
    if (kind === 'version1') LEGACY.version1(path);
    openDatabase(path).close();
    let db = new DatabaseSync(path);
    const schema = storedSchema(db);
    const rows = allRows(db);
    db.close();

    openDatabase(path).close();
    db = new DatabaseSync(path);
    assert.deepEqual(storedSchema(db), schema);
    assert.deepEqual(allRows(db), rows);
    db.close();
  });
}

const ADD_NOTES = `-- A test change: a new table, and a column on transactions by rebuilding it.
CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL);
DROP VIEW IF EXISTS transaction_lines;
CREATE TABLE transactions_new (
  transaction_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  authorized_date TEXT,
  name TEXT NOT NULL,
  merchant_name TEXT,
  amount REAL NOT NULL,
  iso_currency_code TEXT,
  pending INTEGER NOT NULL DEFAULT 0,
  plaid_category_primary TEXT,
  plaid_category_detailed TEXT,
  plaid_category_confidence TEXT,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  category_source TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  fund_id INTEGER REFERENCES funds(id) ON DELETE SET NULL,
  fund_source TEXT,
  note_id INTEGER REFERENCES notes(id) ON DELETE SET NULL
);
INSERT INTO transactions_new (transaction_id, account_id, date, authorized_date, name, merchant_name, amount,
  iso_currency_code, pending, plaid_category_primary, plaid_category_detailed, plaid_category_confidence,
  category_id, category_source, updated_at, fund_id, fund_source)
SELECT transaction_id, account_id, date, authorized_date, name, merchant_name, amount,
  iso_currency_code, pending, plaid_category_primary, plaid_category_detailed, plaid_category_confidence,
  category_id, category_source, updated_at, fund_id, fund_source FROM transactions;
DROP TABLE transactions;
ALTER TABLE transactions_new RENAME TO transactions;
CREATE INDEX idx_transactions_date ON transactions(date);
CREATE INDEX idx_transactions_account ON transactions(account_id);
`;

test('a later file runs once, on new and old databases, and keeps rows pointing at a rebuilt table', (t) => {
  const dir = migrationsDir(t, { [next('add_notes')]: ADD_NOTES });
  const path = join(tempDir(t), 'budget.db');
  LEGACY.version1(path);
  const db = openDatabase(path); // the app's files recorded; the extra one is not in the app's folder
  runMigrations(db, dir);
  assert.deepEqual(
    applied(db).map((m) => m.version),
    [...APP_VERSIONS, NEXT],
  );
  assert.ok(
    db
      .prepare('PRAGMA table_info(transactions)')
      .all()
      .some((c) => c.name === 'note_id'),
  );
  // CREATE TABLE notes would fail if it ran again.
  runMigrations(db, dir);
  assert.equal(applied(db).length, NEXT);
  // The rebuild kept the rows and the ones pointing at them (no cascade while it ran).
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transactions').get()?.n, 3);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tax_tags WHERE transaction_id = 't1'").get()?.n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM receipts').get()?.n, 1);
  db.close();

  const fresh = new DatabaseSync(':memory:');
  runMigrations(fresh, dir);
  assert.deepEqual(
    applied(fresh).map((m) => m.version),
    [...APP_VERSIONS, NEXT],
  );
  fresh.close();
});

test('a file edited after it ran stops the start', (t) => {
  const dir = migrationsDir(t, { [next('add_notes')]: ADD_NOTES });
  const db = new DatabaseSync(':memory:');
  runMigrations(db, dir);
  // Only line endings changed: not an edit.
  writeFileSync(join(dir, next('add_notes')), ADD_NOTES.replace(/\n/g, '\r\n'));
  runMigrations(db, dir);
  writeFileSync(join(dir, next('add_notes')), ADD_NOTES.replace('body TEXT', 'text TEXT'));
  assert.throws(() => runMigrations(db, dir), named(next('add_notes'), ' was changed after it ran'));
  db.close();
});

test('0001_baseline.sql is never edited', () => {
  // Every database records this checksum; an edited 0001 would stop them all from
  // starting. Change the schema with a new file at the end instead.
  const [baseline] = readMigrations();
  assert.equal(baseline.checksum, 'b6a3ec8a387b72c8de44d17e0fcc43e55d966b4b5d9c132f9966c8ce5a4d883a');
});

test('a failing file is undone and the database stays at the previous version', (t) => {
  const dir = migrationsDir(t, {
    [next('add_notes')]: ADD_NOTES,
    [next('broken', 1)]: "CREATE TABLE tags (id INTEGER PRIMARY KEY);\nINSERT INTO nowhere VALUES ('x');\n",
  });
  const path = join(tempDir(t), 'budget.db');
  openDatabase(path).close();
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  assert.throws(
    () => runMigrations(db, dir),
    named(next('broken', 1), ' failed and was undone: no such table: nowhere'),
  );
  assert.deepEqual(
    applied(db).map((m) => m.version),
    [...APP_VERSIONS, NEXT],
  );
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'tags'").get()?.n, 0);
  assert.equal(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1);
  db.close();
});

test('a file that would break links is undone', (t) => {
  const dir = migrationsDir(t, {
    [next('orphan')]: "INSERT INTO tax_tags (transaction_id, tag) VALUES ('none', 'medical');\n",
  });
  const db = new DatabaseSync(':memory:');
  assert.throws(() => runMigrations(db, dir), named(next('orphan'), ' failed and was undone: .*would break 1 links'));
  assert.equal(applied(db).length, APP.length);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tax_tags').get()?.n, 0);
  db.close();
});

test('a file that ends the transaction itself is refused before anything runs', (t) => {
  const dir = migrationsDir(t, { [next('commit')]: 'CREATE TABLE early (id INTEGER);\nCOMMIT;\n' });
  const db = new DatabaseSync(':memory:');
  assert.throws(() => runMigrations(db, dir), named(next('commit'), ' must not begin, commit or roll back'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sqlite_master').get()?.n, 0);
  db.close();
  // A trigger's BEGIN ... END is fine.
  const trigger = migrationsDir(t, {
    [next('trigger')]:
      'CREATE TRIGGER goals_touch AFTER UPDATE ON goals BEGIN\n  UPDATE goals SET saved_amount = saved_amount WHERE id = NEW.id;\nEND;\n',
  });
  assert.equal(readMigrations(trigger).length, NEXT);
});

test('a file that slips an END past the check says it may be partly applied', (t) => {
  // END is SQLite's other word for COMMIT; a trigger body ends with END too, so
  // the text check can't refuse it. The runner notices the transaction is gone.
  const dir = migrationsDir(t, {
    [next('end')]: 'CREATE TABLE early (id INTEGER);\nEND;\nCREATE TABLE late (id INTEGER);\n',
  });
  const db = new DatabaseSync(':memory:');
  runMigrations(db, migrationsDir(t, {}));
  assert.throws(
    () => runMigrations(db, dir),
    (err: Error) =>
      named(
        next('end'),
        ' failed: .*ended the transaction itself, so it may be partly applied\\. Restore the backup\\.',
      ).test(err.message) && !/undone/.test(err.message),
  );
  assert.equal(applied(db).length, APP.length);
  assert.equal(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1);
  db.close();
});

test('rebuilding a table keeps links that were already broken from counting as new', (t) => {
  // tax_tags has a TEXT primary key, so a rebuild renumbers its rowids.
  const dir = migrationsDir(t, {
    [next('rebuild_tax_tags')]: `CREATE TABLE tax_tags_new (
  transaction_id TEXT PRIMARY KEY REFERENCES transactions(transaction_id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO tax_tags_new (transaction_id, tag, updated_at) SELECT transaction_id, tag, updated_at FROM tax_tags;
DROP TABLE tax_tags;
ALTER TABLE tax_tags_new RENAME TO tax_tags;
`,
  });
  const db = new DatabaseSync(':memory:');
  runMigrations(db, migrationsDir(t, {}));
  db.exec('PRAGMA foreign_keys = OFF');
  // A gap in the rowids (a deleted row) before an orphan that was already there.
  db.exec("INSERT INTO tax_tags (transaction_id, tag) VALUES ('gone-1', 'medical'), ('gone-2', 'medical')");
  db.exec("DELETE FROM tax_tags WHERE transaction_id = 'gone-1'");
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, dir);
  assert.equal(applied(db).length, NEXT);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tax_tags').get()?.n, 1);
  db.close();
});

test('a database with an update this version does not have is refused', (t) => {
  const dir = migrationsDir(t, { [next('add_notes')]: ADD_NOTES });
  const db = new DatabaseSync(':memory:');
  runMigrations(db, dir);
  assert.throws(
    () => runMigrations(db),
    named(`has had update ${next('add_notes')}`, ", which this version of the app doesn't have"),
  );
  db.close();
});

test('migration files must be numbered without gaps or repeats', (t) => {
  assert.throws(() => readMigrations(migrationsDir(t, { [next('skip', 1)]: '' })), /without gaps or repeats/);
  assert.throws(() => readMigrations(migrationsDir(t, { '0001_again.sql': '' })), /without gaps or repeats/);
  assert.throws(() => readMigrations(migrationsDir(t, { '2_bad name.sql': '' })), /must be named like/);
});

test('an old database that still differs from 0001 after the old upgrade is refused and left unrecorded', (t) => {
  const path = join(tempDir(t), 'budget.db');
  const old = new DatabaseSync(path);
  old.exec(SCHEMA);
  old.exec('ALTER TABLE goals ADD COLUMN colour TEXT; CREATE INDEX idx_goal_names ON goals(name)');
  old.close();
  assert.throws(
    () => openDatabase(path),
    (err: Error) =>
      /differ from what that file makes/.test(err.message) &&
      err.message.includes('table goals is different (definitions has extra colour TEXT;') &&
      err.message.includes("index idx_goal_names shouldn't be there"),
  );
  const db = new DatabaseSync(path);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'schema_migrations'").get()?.n, 0);
  db.close();
});

test('comments, spacing, quotes and column order do not count as differences in an old database', (t) => {
  const path = join(tempDir(t), 'budget.db');
  const old = new DatabaseSync(path);
  old.exec(
    SCHEMA.replace(
      /CREATE TABLE IF NOT EXISTS settings \([^;]*\);/,
      `CREATE TABLE IF NOT EXISTS "settings" (
         value TEXT   NOT NULL, -- an older comment
         key TEXT PRIMARY KEY
       );`,
    ),
  );
  old.close();
  const db = openDatabase(path);
  assert.equal(applied(db).length, APP.length, 'accepted: 0001 recorded, the later files run');
  db.close();
});

test("0011: sign-ins, Face ID keys and phones there before are the owner's, and nobody is signed out", (t) => {
  const dir = tempDir(t);
  for (const m of readMigrations().filter((m) => m.version < 11)) {
    const file = `${String(m.version).padStart(4, '0')}_${m.name}.sql`;
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, dir);
  db.exec(`INSERT INTO passkeys (id, public_key, counter, transports, name, created_at, last_used_at)
      VALUES ('pk', 'pub', 7, '["internal"]', 'iPhone', '2026-12-01 10:00:00', '2026-12-02 10:00:00');
    INSERT INTO sessions (token_hash, passkey_id, created_at, last_used_at, lasting, passcode_mark)
      VALUES ('face', 'pk', 1, 2, 0, NULL), ('code', NULL, 3, 4, 1, 'mark');
    INSERT INTO push_subscriptions (endpoint, subscription, created_at) VALUES ('https://p/a', '{}', '2026-12-01 10:00:00');`);
  const rows = () => {
    const { passkeys, sessions, push_subscriptions } = allRows(db);
    return { passkeys, sessions, push_subscriptions };
  };
  const before = rows();

  runMigrations(db);
  const owned = (list: unknown[]) => list.map((row) => ({ ...(row as object), person_id: 1 }));
  assert.deepEqual(rows(), {
    passkeys: owned(before.passkeys),
    sessions: owned(before.sessions),
    push_subscriptions: owned(before.push_subscriptions),
  });
  assert.deepEqual(
    { ...db.prepare('SELECT id, name, role, passcode_hash FROM people').get() },
    {
      id: 1,
      name: 'Owner',
      role: 'owner',
      passcode_hash: null,
    },
  );
  // A key's sessions still go with it.
  db.exec("DELETE FROM passkeys WHERE id = 'pk'");
  assert.deepEqual(
    db
      .prepare('SELECT token_hash FROM sessions')
      .all()
      .map((r) => r.token_hash),
    ['code'],
  );
});

test("0012: an account there before is dated by its connection or by SimpleFIN's day, and one entered by hand isn't", (t) => {
  const dir = tempDir(t);
  for (const m of readMigrations().filter((m) => m.version < 12)) {
    const file = `${String(m.version).padStart(4, '0')}_${m.name}.sql`;
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, dir);
  db.exec(`INSERT INTO items (item_id, access_token_enc, kind, provider, created_at) VALUES
      ('plaid', 'x', 'bank', 'plaid', '2026-08-01 02:00:00'),
      ('sf', 'x', 'bank', 'simplefin', '2026-09-01 03:00:00'),
      ('demo-bank', '', 'bank', 'plaid', '2026-12-01 00:00:00'),
      ('manual', '', 'manual', 'plaid', '2026-07-01 00:00:00');
    INSERT INTO accounts (account_id, item_id, name) VALUES
      ('p', 'plaid', 'Checking'), ('s1', 'sf', 'First'), ('s2', 'sf', 'Later'), ('m', 'manual', 'Car'),
      ('d', 'demo-bank', 'Sample');
    INSERT INTO simplefin_accounts (account_id, conn_id, remote_id, added_on) VALUES
      ('s1', 'c', '1', '2026-09-01'), ('s2', 'c', '2', '2026-11-05');`);

  runMigrations(db);
  assert.deepEqual(
    Object.fromEntries(
      db
        .prepare('SELECT account_id, added_at FROM accounts')
        .all()
        .map((r) => [r.account_id, r.added_at]),
    ),
    { p: '2026-08-01 02:00:00', s1: '2026-09-01 03:00:00', s2: '2026-11-05 12:00:00', m: null, d: null },
  );
});

test('people: one owner, members need a passcode, and a removed person takes everything of theirs along', () => {
  const db = openDatabase(':memory:');
  const add = (name: string, role: string, hash: string | null) =>
    db.prepare('INSERT INTO people (name, role, passcode_hash) VALUES (?, ?, ?)').run(name, role, hash).lastInsertRowid;
  assert.throws(() => add('Second', 'owner', null), /UNIQUE/);
  assert.throws(() => add('Sam', 'member', null), /CHECK/);
  const sam = Number(add('Sam', 'member', 'h'));
  assert.throws(() => add('SAM', 'member', 'h'), /UNIQUE/);
  // Whose it is has to be said.
  assert.throws(
    () => db.exec("INSERT INTO sessions (token_hash, created_at, last_used_at) VALUES ('t', 1, 1)"),
    /NOT NULL constraint failed: sessions.person_id/,
  );
  db.exec(`INSERT INTO passkeys (id, person_id, public_key, name) VALUES ('pk', ${sam}, 'pub', 'iPhone');
    INSERT INTO sessions (token_hash, person_id, passkey_id, created_at, last_used_at) VALUES ('t', ${sam}, 'pk', 1, 1);
    INSERT INTO push_subscriptions (endpoint, person_id, subscription) VALUES ('https://p/a', ${sam}, '{}');
    DELETE FROM people WHERE id = ${sam};`);
  for (const table of ['passkeys', 'sessions', 'push_subscriptions'])
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n, 0, table);
  assert.notEqual(Number(add('Alex', 'member', 'h')), sam, 'an id is never used again');
});

test("0015: what is there before was added by the owner and is everyone's", (t) => {
  const dir = tempDir(t);
  for (const m of readMigrations().filter((m) => m.version < 15)) {
    const file = `${String(m.version).padStart(4, '0')}_${m.name}.sql`;
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, dir);
  db.exec(`INSERT INTO people (name, role, passcode_hash) VALUES ('Sam', 'member', 'h');
    INSERT INTO items (item_id, access_token_enc, kind) VALUES ('bank', 'x', 'bank'), ('manual', '', 'manual');
    INSERT INTO accounts (account_id, item_id, name) VALUES ('a', 'bank', 'Checking'), ('car', 'manual', 'Car');
    INSERT INTO alerts (key, kind, title, body) VALUES ('k', 'large', 'Large', 'Body');`);

  runMigrations(db);
  const all = (sql: string) =>
    db
      .prepare(sql)
      .all()
      .map((row) => ({ ...row }));
  assert.deepEqual(all('SELECT item_id, linked_by FROM items ORDER BY item_id'), [
    { item_id: 'bank', linked_by: 1 },
    { item_id: 'manual', linked_by: null },
  ]);
  assert.deepEqual(all('SELECT account_id, person_id, added_by FROM accounts ORDER BY account_id'), [
    { account_id: 'a', person_id: null, added_by: 1 },
    { account_id: 'car', person_id: null, added_by: 1 },
  ]);
  assert.deepEqual(all('SELECT person_id FROM alerts'), [{ person_id: null }]);

  // Someone who linked or added something can't go until that is someone else's; their label just goes.
  db.exec(
    "UPDATE accounts SET person_id = 2 WHERE account_id = 'a'; UPDATE items SET linked_by = 2 WHERE item_id = 'bank'",
  );
  assert.throws(() => db.exec('DELETE FROM people WHERE id = 2'), /FOREIGN KEY/);
  db.exec('UPDATE items SET linked_by = 1; UPDATE accounts SET added_by = 2');
  assert.throws(() => db.exec('DELETE FROM people WHERE id = 2'), /FOREIGN KEY/);
  db.exec('UPDATE accounts SET added_by = 1; DELETE FROM people WHERE id = 2');
  assert.deepEqual(all("SELECT person_id FROM accounts WHERE account_id = 'a'"), [{ person_id: null }]);
});

test('paybacks: a payment is a transaction or cash with a day, once per part, and goes with either side', () => {
  const db = openDatabase(':memory:');
  db.exec(`INSERT INTO items (item_id, access_token_enc) VALUES ('i', 'x');
    INSERT INTO accounts (account_id, item_id, name) VALUES ('a', 'i', 'Checking');
    INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES
      ('dinner', 'a', '2026-11-05', 'Dinner', 120), ('zelle', 'a', '2026-11-09', 'Zelle', -90);
    INSERT INTO transaction_splits (id, transaction_id, amount, owed_by) VALUES (1, 'dinner', 120, 'Sam');`);
  const add = (transactionId: string | null, amount: number, paidOn: string | null) =>
    db
      .prepare('INSERT INTO paybacks (split_id, transaction_id, amount, paid_on) VALUES (1, ?, ?, ?)')
      .run(transactionId, amount, paidOn);
  assert.throws(() => add(null, 5, null), /CHECK/);
  assert.throws(() => add('zelle', 5, '2026-11-09'), /CHECK/);
  assert.throws(() => add('zelle', 0, null), /CHECK/);
  assert.throws(() => add('zelle', 'abc' as never, null), /CHECK/);
  for (const day of ['soon', '2026-02-31', '2026-99-99']) assert.throws(() => add(null, 5, day), /CHECK/, day);
  add('zelle', 90, null);
  assert.throws(() => add('zelle', 5, null), /UNIQUE/);
  add(null, 5, '2026-11-10');
  add(null, 5, '2026-11-10'); // cash twice in a day is fine
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM paybacks').get()?.n;
  db.exec("DELETE FROM transactions WHERE transaction_id = 'zelle'");
  assert.equal(count(), 2);
  db.exec("DELETE FROM transactions WHERE transaction_id = 'dinner'");
  assert.equal(count(), 0);
});
