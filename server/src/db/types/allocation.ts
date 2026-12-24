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
  /** What a raised budget made the category's usual budget; null for anything else, and for raises from before 0015. */
  raised_to: number | null;
  /** The first month a raised budget changed ('YYYY-MM'); null when raised_to is. */
  raised_from: string | null;
};

/** A new allocation: the columns the caller fills in. */
export type NewAllocation = Pick<AllocationRow, 'month' | 'type' | 'target_id' | 'label' | 'amount'> &
  Partial<Pick<AllocationRow, 'raised_to' | 'raised_from'>>;

/** An applied raise of a category's usual budget. */
export type Raise = { id: number; target_id: number; amount: number; raised_to: number; raised_from: string };
