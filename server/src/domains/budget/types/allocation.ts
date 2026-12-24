// The shapes AllocationService takes and returns (../interfaces/allocation-service.ts).
import type { MonthOwed } from '../../../../../shared/types/owed.ts';
import type { AllocationRow } from '../../../db/types/allocation.ts';
import type { MonthSummary } from './budget.ts';
import type { BudgetSettings } from './budget-settings.ts';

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
  /** For a raised budget: what it is now, before the raise. */
  budget_now?: number;
  /** For a raised budget: what the month it would start in was given for itself, and keeps. */
  start_month_budget?: number;
};

/** The month's suggestions, or what it was short by when nothing was left over. */
export type AllocationPlan = {
  summary: MonthSummary;
  settings: BudgetSettings;
  leftover: number;
  /** What charges others owe you for did to the leftover. */
  owed: MonthOwed;
  /** What rollover categories keep of the leftover. Less than `summary.rolled_over` by what others owe you in them. */
  kept_in_rollover: number;
  suggestions: AllocationSuggestion[];
  /** What was already applied for the month (only when there was a leftover). */
  applied?: AllocationRow[];
  /** Only when nothing was left over. */
  shortfall?: { amount: number; message: string };
};

/** A leftover allocation as the app sends it. */
export type AllocationInput = { type: string; target_id?: number | string | null; label?: string; amount: unknown };
