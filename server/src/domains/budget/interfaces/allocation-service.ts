// Month end: suggestions for a month's leftover, and applying or undoing what you decided.
// AllocationService (../allocation-service.ts) fills these.
import type { AllocationRow } from '../../../db/types/allocation.ts';
import type { MonthEndDebt } from '../../../../../shared/types/debt.ts';
import type { PlannedMortgageExtra, AllocationPlan, AllocationInput } from '../types/allocation.ts';

export interface IReadonlyAllocationService {
  /** The extra mortgage payments payoff plans call for in the month after `month`. */
  getPlannedMortgageExtras(month: string): PlannedMortgageExtra[];
  /**
   * The debt month end aims leftover at, from the saved strategy, for the month before `today`'s (the one the
   * Month end screen opens on), and the debts it leaves out and why.
   */
  getMonthEndDebt(today: string): MonthEndDebt;
  /** Where the month's leftover could go, most important first; `today` dates the fund set-asides and a mortgage's months left. */
  suggestAllocations(month: string, options: { today: string }): AllocationPlan;
}

export interface IAllocationService extends IReadonlyAllocationService {
  /**
   * Records the month's allocations: credits goals, puts money in funds and raises budgets from
   * next month on, all together; returns them. 400 for a bad one or a month not over by `today`, 409 if the month was applied already.
   */
  applyAllocations(month: string, allocations: AllocationInput[], options: { today: string }): AllocationRow[];
  /** Takes back everything the month's allocations did, all together. A raised budget you changed since stays. */
  undoAllocations(month: string, options: { today: string }): void;
}
