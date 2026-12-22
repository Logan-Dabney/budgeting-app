// What you set on a pending charge, moved to the posted one that replaces it.
// PendingChargeService (../pending-charge-service.ts) fills this.

export interface IPendingChargeService {
  /**
   * For each new transaction that takes a pending one's place (`pending_transaction_id`), moves
   * what you set on the pending one. Call it with both saved, before the pending one is deleted
   * and before the rules sort. What is already set on the posted one wins.
   */
  movePicksToPosted(added: { transaction_id: string; pending_transaction_id?: string | null }[]): void;
}
