// Which banks are still sending their older transactions. HistoryLoadService (../history-load-service.ts) keeps these.
import type { LinkRow } from '../../../db/types/link.ts';

export interface IReadonlyHistoryLoadService {
  /** Whether any bank's history is still coming in, so averages over past months would be too low. */
  isHistoryLoading(): boolean;
}

export interface IHistoryLoadService extends IReadonlyHistoryLoadService {
  /** A bank was just linked: its history is on its way. */
  startHistoryLoad(itemId: string): void;
  /** Its history is all in, or the connection was removed. */
  finishHistoryLoad(itemId: string): void;
  /** At startup: banks linked in the last day are checked again, since what was loading isn't stored. */
  resumeHistoryLoads(now: Date): void;
  /** The banks to sync now. Each call uses up one of a bank's tries; one with none left is given up on. */
  takeLinksToSync(): LinkRow[];
}
