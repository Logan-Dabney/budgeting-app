// The simplefin_links table. Statements run inside whatever transaction the caller has open.
import type { ISimplefinLinkStore } from '../interfaces/simplefin-link-store.ts';
import type { SimplefinLinkRow } from '../types/simplefin.ts';
import { BaseStore } from './base-store.ts';

export class SimplefinLinkStore extends BaseStore implements ISimplefinLinkStore {
  #byId = this.db.prepare<[itemId: string], SimplefinLinkRow>('SELECT * FROM simplefin_links WHERE item_id = ?');
  #reset = this.db.prepare<[itemId: string]>(
    'INSERT INTO simplefin_links (item_id) VALUES (?) ON CONFLICT(item_id) DO UPDATE SET last_tried_at = NULL',
  );
  #setLastTried = this.db.prepare<{ itemId: string; at: string }>(
    'UPDATE simplefin_links SET last_tried_at = :at WHERE item_id = :itemId',
  );
  #countRequest = this.db.prepare<{ itemId: string; day: string }>(`
      UPDATE simplefin_links
      SET requests_made = CASE WHEN requests_on = :day THEN requests_made + 1 ELSE 1 END, requests_on = :day
      WHERE item_id = :itemId`);
  #pause = this.db.prepare<{ itemId: string; day: string }>(
    'UPDATE simplefin_links SET paused_on = :day WHERE item_id = :itemId',
  );

  getSimplefinLink(itemId: string): SimplefinLinkRow | undefined {
    return this.#byId.get(itemId);
  }

  resetSimplefinLink(itemId: string): void {
    this.#reset.run(itemId);
  }

  setSimplefinLastTried(itemId: string, at: string): void {
    this.#setLastTried.run({ itemId, at });
  }

  countSimplefinRequest(itemId: string, day: string): void {
    this.#countRequest.run({ itemId, day });
  }

  pauseSimplefinLink(itemId: string, day: string): void {
    this.#pause.run({ itemId, day });
  }
}
