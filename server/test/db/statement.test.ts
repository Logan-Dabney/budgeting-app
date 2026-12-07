import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Statement } from '../../src/db/statement.ts';

test('a Statement binds ? and named values and returns typed rows', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT)');

  const insert = new Statement<{ title: string; body: string | null }>(
    db,
    'INSERT INTO notes (title, body) VALUES (:title, :body)',
  );
  const first = insert.run({ title: 'a', body: 'one' });
  assert.equal(first.changes, 1);
  assert.equal(Number(first.lastInsertRowid), 1);
  insert.run({ title: 'b', body: null });

  const byId = new Statement<[id: number], { id: number; title: string; body: string | null }>(
    db,
    'SELECT * FROM notes WHERE id = ?',
  );
  assert.deepEqual({ ...byId.get(2) }, { id: 2, title: 'b', body: null });
  assert.equal(byId.get(99), undefined);

  const all = new Statement<[], { title: string }>(db, 'SELECT title FROM notes ORDER BY id');
  assert.deepEqual(
    all.all().map((r) => r.title),
    ['a', 'b'],
  );

  const count = new Statement<[], { n: number }>(db, 'SELECT COUNT(*) AS n FROM notes');
  assert.equal(count.get().n, 2);

  const remove = new Statement<[id: number]>(db, 'DELETE FROM notes WHERE id = ?');
  assert.equal(remove.run(1).changes, 1);
  assert.equal(remove.run(1).changes, 0);
});

// Never run: tsc (npm run lint) checks that these calls are refused.
export function refusedCalls(db: DatabaseSync) {
  const insert = new Statement<{ title: string; body: string | null }>(db, 'SELECT :title, :body');
  // @ts-expect-error a named value left out would bind NULL
  insert.run({ title: 'a' });
  const byId = new Statement<[id: number]>(db, 'SELECT ?');
  // @ts-expect-error one ? takes one value
  byId.run(1, 2);
}
