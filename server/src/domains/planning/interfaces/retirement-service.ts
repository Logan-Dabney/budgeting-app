// The retirement projection: your saved plan, your actual numbers and when you could stop
// working. RetirementService (../retirement-service.ts) fills these.
import type { RetirementPlan, SavingsHistory, RetirementActuals, RetirementSummary } from '../types/retirement.ts';

export interface IReadonlyRetirementService {
  /** The saved plan, with the defaults for anything not saved. */
  getRetirementPlan(): RetirementPlan;
  /** Over the 6 months before `month` ('YYYY-MM'). */
  getSavingsHistory(month: string): SavingsHistory;
  getRetirementActuals(today: string): RetirementActuals;
  /** Pass plan fields in `overrides` to try other numbers without saving them. */
  getRetirementSummary(today: string, overrides?: Record<string, unknown> | null): RetirementSummary;
}

export interface IRetirementService extends IReadonlyRetirementService {
  /** Checks and saves the plan; anything left out keeps its saved value. 400 for a bad value. */
  saveRetirementPlan(input: Record<string, unknown>): RetirementPlan;
}
