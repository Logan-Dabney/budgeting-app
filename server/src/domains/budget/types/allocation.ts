// The shapes AllocationService takes and returns (../interfaces/allocation-service.ts).
import type { AllocationRow } from '../../../db/types/allocation.ts';
import type { MonthSummary } from './budget.ts';
import type { BudgetSettings } from './budget-settings.ts';
import type { Debt } from '../../planning/types/debt.ts';

/** An extra mortgage payment a payoff plan calls for, and what it is made of. */
export type PlannedMortgageExtra = {
  account_id: string;
  name: string;
  amount: number;
  parts: { amount: number; what: string }[];
};

/** The debt month end suggests putting leftover toward, with its rate as the strategies sort it. */
export type MonthEndDebt = Debt & { rate: number };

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
