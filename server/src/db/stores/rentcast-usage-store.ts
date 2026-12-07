// The rentcast_usage table. Statements run inside whatever transaction the caller has open.
import type { IRentcastUsageStore } from '../interfaces/rentcast-usage-store.ts';
import { UsesDatabase } from '../database.ts';

export class RentcastUsageStore extends UsesDatabase implements IRentcastUsageStore {
  #used = this.db.prepare<[month: string], { requests: number }>('SELECT requests FROM rentcast_usage WHERE month = ?');
  #count = this.db.prepare<[month: string]>(`
      INSERT INTO rentcast_usage (month, requests) VALUES (?, 1)
      ON CONFLICT(month) DO UPDATE SET requests = requests + 1`);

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
