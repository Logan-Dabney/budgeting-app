// The allocations table: applying and undoing a month's leftover
// (domains/budget/allocation-service.ts), and what month ends put toward each goal (domains/funds/goal-service.ts).
import type { AllocationRow, NewAllocation } from '../types/allocation.ts';

export interface IReadonlyAllocationStore {
  /** In the order they were applied. */
  getAllocationsForMonthInAppliedOrder(month: string): AllocationRow[];
  countAllocationsForMonth(month: string): number;
  /** Everything month ends have put toward the goal, 0 when nothing. */
  getGoalAllocationTotal(goalId: number): number;
}

export interface IAllocationStore extends IReadonlyAllocationStore {
  /** Returns the new allocation's id. */
  insertAllocation(allocation: NewAllocation): number;
  deleteAllocationsForMonth(month: string): void;
}
