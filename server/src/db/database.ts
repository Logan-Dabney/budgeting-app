// The database as the stores and reports see it: one method, prepare, which returns a
// Statement that knows its types (statement.ts). Built once over the connection
// (db/index.ts); migrations, backups and transactions use the connection itself.
//
//   #byId: Statement<[id: string], AlertRow>;
//   this.#byId = db.prepare('SELECT * FROM alerts WHERE id = ?');
//
// The types come from the field the statement is assigned to, or are given in a call:
// db.prepare<typeof values, ActivityRow>(sql).
import type { DatabaseSync } from 'node:sqlite';
import { Statement } from './statement.ts';
import type { StatementValues } from './statement.ts';

export class Database {
  #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** Prepares a statement once; keep it and run it as often as needed. */
  prepare<V extends StatementValues = [], R = never>(sql: string): Statement<V, R> {
    return new Statement<V, R>(this.#db.prepare(sql));
  }
}
