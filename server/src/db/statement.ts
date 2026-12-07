// A prepared statement that knows its types: the values it takes (V) and the row it returns (R).
// node:sqlite types every value as SQLInputValue and every row as a plain record, so each store
// states both once, where it prepares the statement, instead of casting at every call.
//
//   #byId = new Statement<[id: string], AlertRow>(db, 'SELECT * FROM alerts WHERE id = ?');
//   #insert = new Statement<NewAlert>(db, 'INSERT INTO alerts (key, kind) VALUES (:key, :kind)');
//
// V is a tuple for `?` values ([] for none), or an object type for named `:values`. With named
// values, the type check catches a value left out, which SQLite would otherwise bind as NULL
// without a word. The row type is still a promise about the SQL, not checked when it runs.
import type { DatabaseSync, SQLInputValue, StatementResultingChanges, StatementSync } from 'node:sqlite';

/** Named values: the object's keys are the `:names` in the SQL. */
type NamedValues = { [name: string]: SQLInputValue };
type Values = readonly SQLInputValue[] | NamedValues;
type Args<V extends Values> = V extends readonly SQLInputValue[] ? V : [values: V];

export class Statement<V extends Values = [], R = never> {
  #statement: StatementSync;

  constructor(db: DatabaseSync, sql: string) {
    this.#statement = db.prepare(sql);
  }

  /** The first row, or undefined when there is none. */
  get(...values: Args<V>): R | undefined {
    return this.#statement.get(...(values as SQLInputValue[])) as R | undefined;
  }

  /** Every row. */
  all(...values: Args<V>): R[] {
    return this.#statement.all(...(values as SQLInputValue[])) as R[];
  }

  /** Runs a write: how many rows changed, and the last inserted row id. */
  run(...values: Args<V>): StatementResultingChanges {
    return this.#statement.run(...(values as SQLInputValue[]));
  }
}
