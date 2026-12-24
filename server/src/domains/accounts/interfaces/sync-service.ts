// Syncing linked connections with Plaid or SimpleFIN. SyncService (../sync-service.ts) fills these.
import type { LinkRow } from '../../../db/types/link.ts';
import type { SyncResult, SyncTrigger } from '../types/sync.ts';

export interface ISyncService {
  /**
   * Syncs one connection (read again first). While it runs, another call for the same connection
   * gets the same promise instead of calling Plaid again ('link' then syncs once more).
   */
  syncConnection(item: LinkRow, trigger: SyncTrigger): Promise<SyncResult>;
  /** Every connection with a stored token, keyed by institution name (or item id). */
  syncAllConnections(trigger: SyncTrigger): Promise<Record<string, SyncResult>>;
  /** The Sync button: the same, with only what this person may know. Of a bank someone else linked, no counts. */
  syncAllConnectionsFor(personId: number): Promise<Record<string, SyncResult>>;
}
