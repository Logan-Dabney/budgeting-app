// Plaid sends about 30 days of a new bank's transactions first and the rest a little later. This
// keeps, in memory, which banks are still waiting for theirs: they sync every minute
// (createHistorySync in jobs/scheduler.ts), and what averages past months waits for them.
import { HISTORY_RESUME_HOURS, HISTORY_SYNC_TRIES } from '../../config/constants.ts';
import { sqliteUtcTime } from '../../utils/dates.ts';
import type { IReadonlyLinkStore } from '../../db/interfaces/link-store.ts';
import type { LinkRow } from '../../db/types/link.ts';
import type { IHistoryLoadService } from './interfaces/history-load-service.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';

export class HistoryLoadService implements IHistoryLoadService {
  #readonlyLinkStore: IReadonlyLinkStore;
  #dateService: IReadonlyDateService;
  // Syncs left before giving up, by connection. Counted, not timed, so a changed clock can't stretch it.
  #triesLeft = new Map<string, number>();

  constructor({
    readonlyLinkStore,
    dateService,
  }: {
    readonlyLinkStore: IReadonlyLinkStore;
    dateService: IReadonlyDateService;
  }) {
    this.#readonlyLinkStore = readonlyLinkStore;
    this.#dateService = dateService;
  }

  isHistoryLoading(): boolean {
    // The averages leave a private bank out, so they don't wait for it.
    return [...this.#triesLeft.keys()].some((itemId) => !this.#readonlyLinkStore.isPrivateLink(itemId));
  }

  startHistoryLoad(itemId: string): void {
    this.#triesLeft.set(itemId, HISTORY_SYNC_TRIES);
  }

  finishHistoryLoad(itemId: string): void {
    this.#triesLeft.delete(itemId);
  }

  resumeHistoryLoads(): void {
    const since = sqliteUtcTime(new Date(this.#dateService.getNow().getTime() - HISTORY_RESUME_HOURS * 60 * 60 * 1000));
    for (const link of this.#readonlyLinkStore.getSyncableLinks('plaid'))
      if (link.kind === 'bank' && link.created_at >= since) this.startHistoryLoad(link.item_id);
  }

  takeLinksToSync(): LinkRow[] {
    return [...this.#triesLeft].flatMap(([itemId, tries]) => {
      const link = tries > 0 ? this.#readonlyLinkStore.getLinkById(itemId) : undefined;
      if (!link) {
        this.finishHistoryLoad(itemId);
        return [];
      }
      this.#triesLeft.set(itemId, tries - 1);
      return [link];
    });
  }
}
