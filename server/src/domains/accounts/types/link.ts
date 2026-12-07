// The shapes LinkService takes and returns (../interfaces/link-service.ts).
import type { SyncResult } from './sync.ts';

/** What Plaid Link hands back. `kind` is bank, investments or liabilities (bank otherwise). */
export type LinkRequest = {
  publicToken: string;
  institution?: { institution_id?: string; name?: string };
  kind?: unknown;
};

/** The new connection and its first sync. */
export type LinkedConnection = { item_id: string; sync: SyncResult };

/** The connection removed, and whether Plaid was told. */
export type RemovedConnection = { removed: string; plaid_notified: boolean };
