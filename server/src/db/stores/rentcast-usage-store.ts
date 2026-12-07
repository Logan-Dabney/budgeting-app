// The rentcast_usage table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { IRentcastUsageStore } from '../interfaces/rentcast-usage-store.ts';
import { Statement } from '../statement.ts';

export class RentcastUsageStore implements IRentcastUsageStore {
  #used: Statement<[month: string], { requests: number }>;
  #count: Statement<[month: string]>;

  constructor(db: DatabaseSync) {
    this.#used = new Statement(db, 'SELECT requests FROM rentcast_usage WHERE month = ?');
    this.#count = new Statement(
      db,
      `
      INSERT INTO rentcast_usage (month, requests) VALUES (?, 1)
      ON CONFLICT(month) DO UPDATE SET requests = requests + 1`,
    );
  }

  getRentcastRequestsUsed(month: string): number {
    return this.#used.get(month)?.requests ?? 0;
  }

  takeRentcastRequest(month: string, limit: number): boolean {
    // Written so a limit that isn't a number refuses instead of allowing every request.
    if (!(this.getRentcastRequestsUsed(month) < limit)) return false;
    this.#count.run(month);
    return true;
  }
}
