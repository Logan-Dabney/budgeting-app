// The connection to SQLite: opening it and running writes together.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Opens (or creates) the database file with the settings every connection uses.
// openDatabase (index.ts) then brings its tables up to date.
export function openConnection(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  return db;
}

// Runs fn's writes all together or not at all. fn must be synchronous. Calls
// can nest: an inner one becomes a savepoint inside the outer transaction.
const depth = new WeakMap<DatabaseSync, number>();
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  const level = depth.get(db) ?? 0;
  const name = `sp${level}`;
  db.exec(level === 0 ? 'BEGIN' : `SAVEPOINT ${name}`);
  depth.set(db, level + 1);
  try {
    const result = fn();
    if (result && typeof (result as { then?: unknown }).then === 'function')
      throw new Error('transaction() needs a synchronous function');
    db.exec(level === 0 ? 'COMMIT' : `RELEASE ${name}`);
    return result;
  } catch (err) {
    db.exec(level === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`);
    throw err;
  } finally {
    depth.set(db, level);
  }
}

// Runs fn in a transaction with foreign keys off, as SQLite needs for
// rebuilding a table, then refuses to commit if fn broke a link (a row
// pointing at one that isn't there). Links that were already broken aren't
// fn's doing, so only new ones stop it. `what` names the change in the error.
export function changeSchema(db: DatabaseSync, what: string, fn: () => void): void {
  db.exec('PRAGMA foreign_keys = OFF'); // has no effect inside a transaction
  try {
    transaction(db, () => {
      const before = new Set(brokenLinks(db));
      fn();
      const broken = brokenLinks(db).filter((link) => !before.has(link));
      if (broken.length) {
        throw new Error(`${what} would break ${broken.length} links, first in ${broken[0]}`);
      }
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

function brokenLinks(db: DatabaseSync): string[] {
  return db
    .prepare('PRAGMA foreign_key_check')
    .all()
    .map((r) => `${r.table} row ${r.rowid} -> ${r.parent}`);
}

// Writes a consistent copy of the whole database to a new file (for backups).
// VACUUM INTO works while the app keeps using the database.
export function snapshot(db: DatabaseSync, path: string): void {
  db.prepare('VACUUM INTO ?').run(path);
}
