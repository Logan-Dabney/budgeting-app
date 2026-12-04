// Writes a consistent copy of the database, safe to run while the server is up.
// Usage: node scripts/backup.js [output file]
// Default output: backups/budget-YYYY-MM-DD-HHMM.db next to the database.
import 'dotenv/config';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const source = process.env.DATABASE_PATH || './data/budget.db';
if (!existsSync(source)) {
  console.error(`No database at ${source}`);
  process.exit(1);
}
const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');
const target = resolve(process.argv[2] || join(dirname(source), 'backups', `budget-${stamp}.db`));
if (existsSync(target)) {
  console.error(`${target} already exists`);
  process.exit(1);
}
mkdirSync(dirname(target), { recursive: true });
const db = new DatabaseSync(source, { readOnly: true });
db.prepare('VACUUM INTO ?').run(target);
db.close();
console.log(`Backed up ${source} to ${target}`);
