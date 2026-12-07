// Savings goals: the list with what each needs per month, and adding, changing and deleting
// them. GoalService (../goal-service.ts) fills these.
import type { GoalRow } from '../../../db/types/goal.ts';
import type { GoalBody, GoalWithPace } from '../types/goal.ts';

export interface IReadonlyGoalService {
  /** Every goal, paced from `month` ('YYYY-MM'). */
  getGoals(month: string): GoalWithPace[];
}

export interface IGoalService extends IReadonlyGoalService {
  /** 400 without a name. */
  createGoal(body?: GoalBody): GoalRow;
  /** 404 for an unknown goal. */
  updateGoal(id: unknown, body?: GoalBody): GoalRow;
  /** Returns the id; 400 for the emergency fund. */
  deleteGoal(id: unknown): number;
}
