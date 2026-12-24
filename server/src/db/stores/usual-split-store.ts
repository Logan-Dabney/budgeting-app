// The usual_splits table: one row for a pair, the lower id first. Statements run inside whatever
// transaction the caller has open.
import type { IUsualSplitStore } from '../interfaces/usual-split-store.ts';
import { BaseStore } from './base-store.ts';

type Pair = { firstId: number; secondId: number };

export class UsualSplitStore extends BaseStore implements IUsualSplitStore {
  #ofPair = this.db.prepare<Pair, { second_percent: number }>(
    'SELECT second_percent FROM usual_splits WHERE first_id = :firstId AND second_id = :secondId',
  );
  #upsert = this.db.prepare<Pair & { percent: number }>(`
      INSERT INTO usual_splits (first_id, second_id, second_percent) VALUES (:firstId, :secondId, :percent)
      ON CONFLICT(first_id, second_id) DO UPDATE SET second_percent = excluded.second_percent`);

  getUsualPercent(personId: number, otherId: number): number | undefined {
    const row = this.#ofPair.get({ firstId: Math.min(personId, otherId), secondId: Math.max(personId, otherId) });
    return row && (personId > otherId ? row.second_percent : 100 - row.second_percent);
  }

  setUsualPercent(personId: number, otherId: number, percent: number): void {
    this.#upsert.run({
      firstId: Math.min(personId, otherId),
      secondId: Math.max(personId, otherId),
      percent: personId > otherId ? percent : 100 - percent,
    });
  }
}
