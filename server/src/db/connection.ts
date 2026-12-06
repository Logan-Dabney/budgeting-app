// The connection to SQLite: opening it and running writes together.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Opens (or creates) the database file with the settings every connection uses.
// openDatabase (index.ts) then brings its tables up to date.
export function openConnection(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  // A second process opening it (a script during a restart) waits up to 5 s
  // for a write lock instead of failing at once.
  const db = new DatabaseSync(path, { timeout: 5000 });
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
    // fn may have ended the transaction itself (a stray COMMIT or END): then
    // there is nothing left to roll back, and the error must not be replaced.
    if (level > 0 || db.isTransaction) db.exec(level === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`);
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
  // Inside another transaction foreign keys can't be switched off, so a
  // DROP TABLE would cascade: refuse instead.
  if (db.isTransaction) throw new Error(`${what} can't run inside another transaction`);
  db.exec('PRAGMA foreign_keys = OFF'); // has no effect inside a transaction
  try {
    transaction(db, () => {
      const before = brokenLinks(db);
      fn();
      if (!db.isTransaction) {
        throw new PartlyAppliedError(`${what} ended the transaction itself, so it may be partly applied`);
      }
      const added = newlyBroken(before, brokenLinks(db));
      if (added.length) {
        throw new Error(`${what} would break ${added.length} links, first in ${added[0]}`);
      }
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

// A change that committed part of itself: it can't be undone, so the error
// must not say it was.
export class PartlyAppliedError extends Error {}

// Broken links counted per "table -> parent", not listed by row: rebuilding a
// table renumbers its rowids, so a link already broken would look new.
function brokenLinks(db: DatabaseSync): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of db.prepare('PRAGMA foreign_key_check').all()) {
    const key = `${r.table} -> ${r.parent}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function newlyBroken(before: Map<string, number>, after: Map<string, number>): string[] {
  const added: string[] = [];
  for (const [key, count] of after) {
    const more = count - (before.get(key) ?? 0);
    if (more > 0) added.push(`${key} (${more} more)`);
  }
  return added;
}

// Writes a consistent copy of the whole database to a new file (for backups).
// VACUUM INTO works while the app keeps using the database.
export function snapshot(db: DatabaseSync, path: string): void {
  db.prepare('VACUUM INTO ?').run(path);
}
