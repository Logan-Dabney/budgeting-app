// Bringing an existing database up to date: columns added since it was made,
// then numbered migrations for changes adding a column can't make.
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './connection.ts';

// Columns added after the first release. CREATE TABLE IF NOT EXISTS won't add
// them to an existing database, so add any that are missing.
const ADDED_COLUMNS = {
  sessions: {
    lasting: 'INTEGER NOT NULL DEFAULT 0', // 1: a passcode sign-in the device keeps (longer limits)
    passcode_mark: 'TEXT', // passcode sessions: which passcode signed in (see passkeys.js)
  },
  accounts: {
    interest_rate: 'REAL', // APR in percent, for cards and loans (you enter it)
    min_payment: 'REAL', // minimum monthly payment, for cards and loans
    note: 'TEXT', // manual accounts: anything you want to remember
    next_payment_due: 'TEXT', // cards and loans, from Plaid Liabilities
    terms_source: 'TEXT', // 'plaid' when the rate and payment come from the lender
  },
  rules: {
    starts_on: 'TEXT', // 'YYYY-MM-DD': only sort transactions from this day on (NULL = past ones too)
    min_amount: 'REAL', // optional: only amounts at least this big (ignoring sign)
    max_amount: 'REAL', // optional: only amounts at most this big
    fund_id: 'INTEGER', // optional: matching spending draws from this sinking fund
  },
  transactions: {
    fund_id: 'INTEGER', // the sinking fund this was paid from (see funds.js)
    fund_source: 'TEXT', // 'rule' | 'user' (NULL = no fund)
  },
  transaction_splits: {
    fund_id: 'INTEGER', // the sinking fund this part was paid from
  },
  home_values: {
    bedrooms: 'REAL', // your home's details, sent with each value estimate
    bathrooms: 'REAL',
    square_footage: 'REAL',
    rentcast_facts: 'TEXT', // JSON: the beds, baths, size etc. RentCast used last time
    comparables: 'INTEGER', // how many nearby sales it compared against
  },
};

export function addMissingColumns(db: DatabaseSync) {
  for (const [table, columns] of Object.entries(ADDED_COLUMNS)) {
    const have = new Set(
      db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((c) => c.name),
    );
    for (const [name, type] of Object.entries(columns)) {
      if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
  }
}

// Numbered schema changes that adding a column can't do (constraints,
// indexes, renames, backfills). The database's PRAGMA user_version says how
// many have run. Each runs in a transaction with foreign keys off, as SQLite
// needs for rebuilding a table, and the rebuilt tables are checked before it
// commits. Add new ones at the end; never change or reorder old ones.
export const MIGRATIONS: ((db: DatabaseSync) => void)[] = [
  // 1: fund_id points at funds, so deleting a fund clears it everywhere (#56).
  (db: DatabaseSync) => {
    for (const table of ['transactions', 'transaction_splits', 'rules']) {
      // Anything pointing at a fund that's gone would fail the new constraint.
      db.exec(`UPDATE ${table} SET fund_id = NULL WHERE fund_id IS NOT NULL AND fund_id NOT IN (SELECT id FROM funds)`);
      rebuildTable(db, table, (sql) =>
        sql.replace(/\bfund_id INTEGER\b(?! REFERENCES)/, 'fund_id INTEGER REFERENCES funds(id) ON DELETE SET NULL'),
      );
    }
  },
];

export function schemaVersion(db: DatabaseSync): number {
  return db.prepare('PRAGMA user_version').get().user_version as number;
}

export function runMigrations(db: DatabaseSync) {
  const start = schemaVersion(db);
  if (start >= MIGRATIONS.length) return;
  for (let version = start; version < MIGRATIONS.length; version++) {
    db.exec('PRAGMA foreign_keys = OFF'); // has no effect inside a transaction
    try {
      transaction(db, () => {
        // Links that were already broken aren't this update's doing, so only new ones stop it.
        const before = new Set(brokenLinks(db));
        MIGRATIONS[version](db);
        const broken = brokenLinks(db).filter((link) => !before.has(link));
        if (broken.length) {
          throw new Error(`Database update ${version + 1} would break ${broken.length} links, first in ${broken[0]}`);
        }
        db.exec(`PRAGMA user_version = ${version + 1}`);
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }
}

function brokenLinks(db: DatabaseSync) {
  return db
    .prepare('PRAGMA foreign_key_check')
    .all()
    .map((r) => `${r.table} row ${r.rowid} -> ${r.parent}`);
}

// SQLite's way to change a table's definition: make the new table, copy the
// rows, swap it in and put its indexes back. Call it from a migration.
export function rebuildTable(db: DatabaseSync, table: string, changeSql: (sql: string) => string) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table).sql as string;
  const next = changeSql(sql);
  if (next === sql) return;
  const indexes = db
    .prepare("SELECT sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND tbl_name = ? AND sql IS NOT NULL")
    .all(table)
    .map((r) => r.sql as string);
  // The view would block the rename; openDatabase makes it again (createViews in schema.ts).
  db.exec('DROP VIEW IF EXISTS transaction_lines');
  const temp = `${table}__new`;
  const cols = db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((c) => c.name)
    .join(', ');
  db.exec(next.replace(/^CREATE TABLE\s+("?)\w+\1/i, `CREATE TABLE ${temp}`));
  db.exec(`INSERT INTO ${temp} (${cols}) SELECT ${cols} FROM ${table}`);
  db.exec(`DROP TABLE ${table}`);
  db.exec(`ALTER TABLE ${temp} RENAME TO ${table}`);
  for (const create of indexes) db.exec(create);
}
