import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Database } from '../../src/db/database.ts';

test('a prepared Statement binds ? and named values and returns typed rows', () => {
  const connection = new DatabaseSync(':memory:');
  connection.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT)');
  const db = new Database(connection);

  const insert = db.prepare<{ title: string; body: string | null }>(
    'INSERT INTO notes (title, body) VALUES (:title, :body)',
  );
  const first = insert.run({ title: 'a', body: 'one' });
  assert.equal(first.changes, 1);
  assert.equal(Number(first.lastInsertRowid), 1);
  insert.run({ title: 'b', body: null });

  const byId = db.prepare<[id: number], { id: number; title: string; body: string | null }>(
    'SELECT * FROM notes WHERE id = ?',
  );
  assert.deepEqual({ ...byId.get(2) }, { id: 2, title: 'b', body: null });
  assert.equal(byId.get(99), undefined);

  const all = db.prepare<[], { title: string }>('SELECT title FROM notes ORDER BY id');
  assert.deepEqual(
    all.all().map((r) => r.title),
    ['a', 'b'],
  );

  const count = db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM notes');
  assert.equal(count.getAggregate().n, 2);
  // getAggregate is for SQL that always returns a row; one that returned none is a mistake.
  assert.throws(() => db.prepare<[], { n: number }>('SELECT 1 AS n WHERE 0').getAggregate(), /returned no row/);

  const remove = db.prepare<[id: number]>('DELETE FROM notes WHERE id = ?');
  assert.equal(remove.run(1).changes, 1);
  assert.equal(remove.run(1).changes, 0);
});

// Never run: tsc (npm run lint) checks that these calls are refused.
export function refusedCalls(db: Database) {
  const insert = db.prepare<{ title: string; body: string | null }>('SELECT :title, :body');
  // @ts-expect-error a named value left out would bind NULL
  insert.run({ title: 'a' });
  const byId = db.prepare<[id: number]>('SELECT ?');
  // @ts-expect-error one ? takes one value
  byId.run(1, 2);
}
