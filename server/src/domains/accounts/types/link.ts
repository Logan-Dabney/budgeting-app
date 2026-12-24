// The shapes LinkService takes and returns (../interfaces/link-service.ts).
import type { LinkSummary } from '../../../db/types/link.ts';
import type { SyncResult } from './sync.ts';

/**
 * GET /api/items: `sandbox` for one of Plaid's made-up test banks, linked with Sandbox keys;
 * `needs_sign_in` for a bank that sends nothing more until someone signs in to it again.
 */
export type Connection = LinkSummary & { sandbox: boolean; needs_sign_in: boolean };

/** What Plaid Link hands back. `kind` is bank, investments or liabilities (bank otherwise). */
export type LinkRequest = {
  publicToken: string;
  institution?: { institution_id?: string; name?: string };
  kind?: unknown;
};

/** The connection linked, or signed in to again, and the sync that followed. */
export type LinkedConnection = { item_id: string; sync: SyncResult };

/** The connection removed, and whether Plaid was told. */
export type RemovedConnection = { removed: string; plaid_notified: boolean };
