// Who owes whom: shared charges with the charge itself, and what they and the payments come to.
import type { LinkedSharedCost, ShareableCharge, SharedEntryRow } from '../types/shared-cost.ts';

export interface IReadonlySharedCostReport {
  getShareableCharge(transactionId: string): ShareableCharge | undefined;
  /** Every shared charge still in the app, with its name, day and amount as they are now. */
  getLinkedSharedCosts(): LinkedSharedCost[];
  /** What each other person owes `personId`, less what they are owed; only those with something shared or paid. */
  getBalancesWith(personId: number): { person_id: number; balance: number }[];
  /** Shared charges and payments between two people, the newest first. */
  getEntriesBetweenNewestFirst(personId: number, otherId: number): SharedEntryRow[];
}
