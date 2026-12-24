// The shapes LinkService takes and returns (../interfaces/link-service.ts).
import type { LinkSummary } from '../../../db/types/link.ts';
import type { SyncResult } from './sync.ts';

/** GET /api/items: `sandbox` for one of Plaid's made-up test banks, linked with Sandbox keys. */
export type Connection = LinkSummary & { sandbox: boolean };

/** What Plaid Link hands back. `kind` is bank, investments or liabilities (bank otherwise). */
export type LinkRequest = {
  publicToken: string;
  institution?: { institution_id?: string; name?: string };
  kind?: unknown;
  /** Who links it. */
  linkedBy: number;
  /** Only they see its accounts, also the ones it adds later. */
  onlyMe?: boolean;
};

/** The new connection and its first sync. */
export type LinkedConnection = { item_id: string; sync: SyncResult };

/** The connection removed, and whether Plaid was told. */
export type RemovedConnection = { removed: string; plaid_notified: boolean };
