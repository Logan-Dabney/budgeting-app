// The rentcast_usage table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IRentcastUsageStore } from '../interfaces/rentcast-usage-store.ts';
import { row } from '../rows.ts';

export class RentcastUsageStore implements IRentcastUsageStore {
  #used: StatementSync;
  #count: StatementSync;

  constructor(db: DatabaseSync) {
    this.#used = db.prepare('SELECT requests FROM rentcast_usage WHERE month = ?');
    this.#count = db.prepare(`
      INSERT INTO rentcast_usage (month, requests) VALUES (?, 1)
      ON CONFLICT(month) DO UPDATE SET requests = requests + 1`);
  }

  getRentcastRequestsUsed(month: string): number {
    return row<{ requests: number }>(this.#used.get(month))?.requests ?? 0;
  }

  takeRentcastRequest(month: string, limit: number): boolean {
    // Written so a limit that isn't a number refuses instead of allowing every request.
    if (!(this.getRentcastRequestsUsed(month) < limit)) return false;
    this.#count.run(month);
    return true;
  }
}
