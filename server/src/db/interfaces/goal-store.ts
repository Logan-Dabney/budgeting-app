// The goals table: the Goals tab (domains/funds/goal-service.ts), month end
// (domains/budget/allocation-service.ts) and the emergency fund made on first start (db/index.ts).
import type { GoalRow, GoalFields } from '../types/goal.ts';

export interface IReadonlyGoalStore {
  getGoalById(id: number): GoalRow | undefined;
  /** The emergency fund first, then by target date (none last). */
  getGoalsInDisplayOrder(): GoalRow[];
  getEmergencyFund(): GoalRow | undefined;
  countEmergencyFunds(): number;
  /** Other goals not reached yet, by target date (none last). */
  getUnfinishedGoalsByTargetDate(): GoalRow[];
}

export interface IGoalStore extends IReadonlyGoalStore {
  /** Returns the new goal's id. */
  insertGoal(goal: GoalFields): number;
  updateGoal(id: number, goal: GoalFields): void;
  deleteGoal(id: number): void;
  /** Adds amount to what is saved (month end). */
  creditGoal(id: number | string, amount: number): void;
  /** Takes amount back off what is saved (undoing a month end). */
  debitGoal(id: number | string, amount: number): void;
  /** The emergency fund a new database starts with. */
  insertEmergencyFund(): void;
}
