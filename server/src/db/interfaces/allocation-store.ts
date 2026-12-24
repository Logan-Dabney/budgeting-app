// The allocations table: applying and undoing a month's leftover
// (domains/budget/allocation-service.ts), and what month ends put toward each goal (domains/funds/goal-service.ts).
import type { AllocationRow, NewAllocation, Raise } from '../types/allocation.ts';

export interface IReadonlyAllocationStore {
  /** In the order they were applied. */
  getAllocationsForMonthInAppliedOrder(month: string): AllocationRow[];
  countAllocationsForMonth(month: string): number;
  /** Everything month ends have put toward the goal, 0 when nothing. */
  getGoalAllocationTotal(goalId: number): number;
  /** An applied raise of a budget; undefined for anything else, and for raises from before 0015. */
  getRaise(id: number): Raise | undefined;
  /** The category's raises applied after allocation `id`, oldest first; without those from before 0015. */
  getRaisesAfter(id: number, categoryId: number): Raise[];
}

export interface IAllocationStore extends IReadonlyAllocationStore {
  /** Returns the new allocation's id. */
  insertAllocation(allocation: NewAllocation): number;
  /** Corrects what a raise made the usual budget, once one under it is undone. */
  updateRaisedTo(id: number, raisedTo: number): void;
  deleteAllocationsForMonth(month: string): void;
}
