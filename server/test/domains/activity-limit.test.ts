import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildTestWiring, OWNER_ID } from '../wiring.ts';

test('the Activity list never returns more than asked, even for a negative limit', () => {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO items (item_id, access_token_enc) VALUES ('i', 'x')");
  db.exec("INSERT INTO accounts (account_id, item_id, name) VALUES ('a', 'i', 'Checking')");
  for (let i = 1; i <= 3; i++) {
    db.prepare('INSERT INTO transactions (transaction_id, account_id, date, name, amount) VALUES (?, ?, ?, ?, ?)').run(
      `t${i}`,
      'a',
      `2026-11-0${i}`,
      'Coffee',
      5,
    );
  }
  // SQLite reads LIMIT -1 as no limit at all.
  assert.equal(buildTestWiring(db).services.transactionService.getTransactions({ limit: -1 }, OWNER_ID).length, 1);
  assert.equal(buildTestWiring(db).services.transactionService.getTransactions({ limit: 2 }, OWNER_ID).length, 2);
  assert.equal(buildTestWiring(db).services.transactionService.getTransactions({}, OWNER_ID).length, 3);
});
