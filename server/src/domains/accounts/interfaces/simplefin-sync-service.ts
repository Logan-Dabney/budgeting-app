// Syncing the SimpleFIN connection. SimplefinSyncService (../simplefin-sync-service.ts) fills this,
// and only SyncService calls it, so two syncs never run at once.
import type { SyncResult, SyncTrigger } from '../types/sync.ts';

export interface ISimplefinSyncService {
  /**
   * Brings in every account of the connection, or answers `skipped` when SimpleFIN was asked too
   * recently for this trigger. `accessUrl` is the decrypted access address. A failure is recorded
   * on the connection and returned, never thrown.
   */
  syncSimplefinLink(itemId: string, accessUrl: string, trigger: SyncTrigger): Promise<SyncResult>;
}
