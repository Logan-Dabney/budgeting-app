// Syncing linked connections with Plaid. SyncService (../sync-service.ts) fills these.
import type { LinkRow } from '../../../db/types/link.ts';

/**
 * What one connection's sync did: counts for a bank, a brokerage or a lender, `removed` when the
 * connection went while it waited, or the error recorded on it.
 */
export type SyncResult = Record<string, unknown>;

export interface ISyncService {
  /**
   * Syncs one connection (read again first). While it runs, another call for the same connection
   * gets the same promise instead of calling Plaid again.
   */
  syncConnection(item: LinkRow): Promise<SyncResult>;
  /** Every connection with a stored token, keyed by institution name (or item id). */
  syncAllConnections(): Promise<Record<string, SyncResult>>;
}
