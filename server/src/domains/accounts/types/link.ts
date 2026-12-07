// The shapes LinkService takes and returns (../interfaces/link-service.ts).
import type { SyncResult } from './sync.ts';

/** The new connection and its first sync. */
export type LinkedConnection = { item_id: string; sync: SyncResult };

/** The connection removed, and whether Plaid was told. */
export type RemovedConnection = { removed: string; plaid_notified: boolean };
