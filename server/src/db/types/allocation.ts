// Rows of the allocations table: what you decided to do with a month's leftover.

/** An allocations row: one thing done with a month's leftover. */
export type AllocationRow = {
  id: number;
  month: string;
  type: string;
  /** A goal, category, fund or account id, by type. */
  target_id: number | string | null;
  label: string;
  amount: number;
  applied_at: string;
};

/** A new allocation: the columns the caller fills in. */
export type NewAllocation = Pick<AllocationRow, 'month' | 'type' | 'target_id' | 'label' | 'amount'>;
