// The shapes SyncService takes and returns (../interfaces/sync-service.ts).

/**
 * What one connection's sync did: counts for a bank, a brokerage or a lender, `removed` when the
 * connection went while it waited, or the error recorded on it.
 */
export type SyncResult = Record<string, unknown>;
