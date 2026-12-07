// Month end: suggestions for a month's leftover, and applying or undoing what you decided.
// AllocationService (../allocation-service.ts) fills these.
import type { AllocationRow } from '../../../db/types/allocation.ts';
import type { MonthSummary } from './budget-service.ts';
import type { BudgetSettings } from './budget-settings-service.ts';

/** An extra mortgage payment a payoff plan calls for, and what it is made of. */
export type PlannedMortgageExtra = {
  account_id: string;
  name: string;
  amount: number;
  parts: { amount: number; what: string }[];
};

/** Where some of the leftover could go. */
export type AllocationSuggestion = {
  type: string;
  target_id: number | string | null;
  label: string;
  amount: number;
  reason: string;
};

/** The month's suggestions, or what it was short by when nothing was left over. */
export type AllocationPlan = {
  summary: MonthSummary;
  settings: BudgetSettings;
  leftover: number;
  suggestions: AllocationSuggestion[];
  /** What was already applied for the month (only when there was a leftover). */
  applied?: AllocationRow[];
  /** Only when nothing was left over. */
  shortfall?: { amount: number; message: string };
};

/** A leftover allocation as the app sends it. */
export type AllocationInput = { type: string; target_id?: number | string | null; label?: string; amount: unknown };

export interface IReadonlyAllocationService {
  /** The extra mortgage payments payoff plans call for in the month after `month`. */
  getPlannedMortgageExtras(month: string): PlannedMortgageExtra[];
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
