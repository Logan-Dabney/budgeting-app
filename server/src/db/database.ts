// The database as the stores and reports see it: one method, prepare, which returns a
// Statement that knows its types (statement.ts). Built once over the connection by
// buildStores (wiring.ts); migrations, backups and transactions use the connection itself.
//
// Stores extend BaseStore (stores/base-store.ts) and reports extend BaseReport
// (reports/base-report.ts). Each prepares its statements once, as fields, with the types on
// the call (the field's type follows from it):
//
//   export class AlertStore extends BaseStore implements IAlertStore {
//     #byId = this.db.prepare<[id: string], AlertRow>('SELECT * FROM alerts WHERE id = ?');
//     #insert = this.db.prepare<NewAlert>('INSERT INTO alerts (key, kind) VALUES (:key, :kind)');
//   }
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
