// Rows of the simplefin_pending_pairs table.

/** A pending charge, and the posted one that came in for it while the pending one was still listed. */
export type SimplefinPendingPairRow = { pending_id: string; posted_id: string };
