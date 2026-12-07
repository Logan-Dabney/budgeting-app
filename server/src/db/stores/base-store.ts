// What every store extends: it keeps the Database (../database.ts) where the store's field
// initializers can use it (they run right after this constructor), so each statement is
// prepared once, when the store is built:
//
//   #byId = this.db.prepare<[id: string], AlertRow>('SELECT * FROM alerts WHERE id = ?');
import type { Database } from '../database.ts';

export abstract class BaseStore {
  protected readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }
}
