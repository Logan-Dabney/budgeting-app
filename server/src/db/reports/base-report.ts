// What every report extends: it keeps the Database (../database.ts) where the report's field
// initializers can use it (they run right after this constructor), so each statement is
// prepared once, when the report is built:
//
//   #lines = this.db.prepare<{ from: string; to: string }, TaxLineRow>(sql);
import type { Database } from '../database.ts';

export abstract class BaseReport {
  protected readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }
}
