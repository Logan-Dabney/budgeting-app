// Month end: suggestions for a month's leftover, and applying or undoing what you decided.
// AllocationService (../allocation-service.ts) fills these.
import type { AllocationRow } from '../../../db/types/allocation.ts';
import type { PlannedMortgageExtra, MonthEndDebt, AllocationPlan, AllocationInput } from '../types/allocation.ts';

export interface IReadonlyAllocationService {
  /** The extra mortgage payments payoff plans call for in the month after `month`. */
  getPlannedMortgageExtras(month: string): PlannedMortgageExtra[];
  /**
   * The debt month end aims leftover at for `month`, from the saved strategy: debts at or above
   * debtMinRate, leaving out mortgages whose payoff plan already gets its own extra.
   */
  getMonthEndDebt(month: string): MonthEndDebt | null;
  /** Where the month's leftover could go, most important first; `today` dates the fund set-asides. */
  suggestAllocations(month: string, options?: { today?: string }): AllocationPlan;
}

export interface IAllocationService extends IReadonlyAllocationService {
  /**
   * Records the month's allocations: credits goals, puts money in funds and raises next month's
   * budgets, all together; returns them. 400 for a bad one, 409 if the month was applied already.
   */
  applyAllocations(month: string, allocations: AllocationInput[]): AllocationRow[];
  /** Takes back everything the month's allocations did, all together. */
  undoAllocations(month: string): void;
}
