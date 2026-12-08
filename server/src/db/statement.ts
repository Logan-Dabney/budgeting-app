// A prepared statement that knows its types: the values it takes (V) and the row it returns (R).
// node:sqlite types every value as SQLInputValue and every row as a plain record, so each store
// states both once, on the field it keeps the statement in. Statements come from
// Database.prepare (database.ts):
//
//   #byId: Statement<[id: string], AlertRow>;
//   #insert: Statement<NewAlert>;
//   this.#byId = db.prepare('SELECT * FROM alerts WHERE id = ?');
//   this.#insert = db.prepare('INSERT INTO alerts (key, kind) VALUES (:key, :kind)');
//
// V is a tuple for `?` values ([] for none), or an object type for named `:values`. With named
// values, the type check catches a value left out, which SQLite would otherwise bind as NULL
// without a word. The row type is still a promise about the SQL, not checked when it runs.
import type { SQLInputValue, StatementResultingChanges, StatementSync } from 'node:sqlite';

/** Named values: the object's keys are the `:names` in the SQL. */
type NamedValues = { [name: string]: SQLInputValue };
export type StatementValues = readonly SQLInputValue[] | NamedValues;
type Args<V extends StatementValues> = V extends readonly SQLInputValue[] ? V : [values: V];

export class Statement<V extends StatementValues = [], R = never> {
  #statement: StatementSync;

  constructor(statement: StatementSync) {
    this.#statement = statement;
  }

  /** The first row, or undefined when there is none. */
  get(...values: Args<V>): R | undefined {
    return this.#statement.get(...(values as SQLInputValue[])) as R | undefined;
  }

  /**
   * The row the SQL always returns: an aggregate with no GROUP BY (`SELECT COUNT(*) AS n ...`),
   * which SQLite answers even over no rows, or `INSERT ... RETURNING`. Throws if there is none.
   */
  getOrThrow(...values: Args<V>): R {
    const row = this.get(...values);
    if (row === undefined) throw new Error('A query that always returns a row returned none');
    return row;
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
