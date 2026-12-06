// The database: open it with openDatabase. Tables, columns and migrations are
// brought up to date on every start, in this order (migration 1 needs the
// columns added before it, and drops the view that is made after it).
import type { DatabaseSync } from 'node:sqlite';
import { openConnection } from './connection.ts';
import { SCHEMA, createViews } from './schema.ts';
import { addMissingColumns, runMigrations } from './migrations.ts';
import { seedDefaults } from '../categories.js';

export { transaction } from './connection.ts';
export { MIGRATIONS, schemaVersion, rebuildTable } from './migrations.ts';

export function openDatabase(path: string): DatabaseSync {
  const db = openConnection(path);
  db.exec(SCHEMA);
  addMissingColumns(db);
  runMigrations(db);
  createViews(db);
  seedDefaults(db);
  return db;
}
