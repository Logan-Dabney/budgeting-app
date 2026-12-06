import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase, MIGRATIONS, schemaVersion, rebuildTable } from '../src/db.js';
import { deleteFund } from '../src/funds.js';

const fundRef = (db, table) =>
  db
    .prepare(`PRAGMA foreign_key_list(${table})`)
    .all()
    .find((f) => f.from === 'fund_id');

test('a new database has every migration applied', () => {
  const db = openDatabase(':memory:');
  assert.equal(schemaVersion(db), MIGRATIONS.length);
  for (const table of ['transactions', 'transaction_splits', 'rules']) {
    assert.equal(fundRef(db, table)?.table, 'funds');
    assert.equal(fundRef(db, table)?.on_delete, 'SET NULL');
  }
});

test('a 1.0.0 database is updated in place, keeping its data', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'budget-migrate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'budget.db');

  // Make a database shaped like 1.0.0: fund_id without a foreign key, version 0.
  let db = openDatabase(path);
  db.exec('PRAGMA foreign_keys = OFF');
  for (const table of ['transactions', 'transaction_splits', 'rules']) {
    rebuildTable(db, table, (sql) => sql.replace(' REFERENCES funds(id) ON DELETE SET NULL', ''));
  }
  db.exec('PRAGMA user_version = 0');
  db.exec("INSERT INTO items (item_id, access_token_enc) VALUES ('i', 'x')");
  db.exec("INSERT INTO accounts (account_id, item_id, name) VALUES ('a', 'i', 'Checking')");
  db.exec("INSERT INTO funds (id, name) VALUES (1, 'Car')");
  db.exec(`INSERT INTO transactions (transaction_id, account_id, date, name, amount, fund_id)
    VALUES ('t1', 'a', '2026-11-01', 'Oil change', 80, 1), ('t2', 'a', '2026-11-02', 'Old', 5, 99)`);
  db.exec("INSERT INTO transaction_splits (transaction_id, amount, fund_id) VALUES ('t1', 80, 1)");
  db.exec("INSERT INTO tax_tags (transaction_id, tag) VALUES ('t1', 'medical')");
  assert.equal(fundRef(db, 'transactions'), undefined);
  db.close();

  db = openDatabase(path);
  assert.equal(schemaVersion(db), MIGRATIONS.length);
  assert.equal(fundRef(db, 'transactions')?.table, 'funds');
  // Rows kept; a link to a fund that no longer exists is cleared.
  const rows = db
    .prepare('SELECT transaction_id, fund_id FROM transactions ORDER BY transaction_id')
    .all()
    .map((r) => ({ ...r }));
  assert.deepEqual(rows, [
    { transaction_id: 't1', fund_id: 1 },
    { transaction_id: 't2', fund_id: null },
  ]);
  // Indexes are back, and tables pointing at transactions still work.
  const indexes = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'transactions'")
    .all()
    .map((r) => r.name);
  assert.ok(indexes.includes('idx_transactions_date'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transaction_lines').get().n, 2);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);

  // Deleting the fund clears it everywhere through the foreign key.
  deleteFund(db, 1);
  assert.equal(db.prepare("SELECT fund_id FROM transactions WHERE transaction_id = 't1'").get().fund_id, null);
  assert.equal(db.prepare('SELECT fund_id FROM transaction_splits').get().fund_id, null);
  // And deleting a transaction still removes its tax tag.
  db.exec("DELETE FROM transactions WHERE transaction_id = 't1'");
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tax_tags').get().n, 0);
  db.close();

  // Opening again runs nothing new.
  const raw = new DatabaseSync(path);
  assert.equal(raw.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  raw.close();
});
