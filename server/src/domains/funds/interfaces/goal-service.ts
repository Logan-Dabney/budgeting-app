// Savings goals: the list with what each needs per month, and adding, changing and deleting
// them. GoalService (../goal-service.ts) fills these.
import type { GoalRow } from '../../../db/types/goal.ts';

/** A goal as the app sends it; numbers may arrive as strings. */
export type GoalBody = {
  name?: string;
  target_amount?: number | string | null;
  target_date?: string | null;
  saved_amount?: number | string;
};

/** A goal with what's left, what it needs per month to hit its date, and what month ends put in. */
export type GoalWithPace = GoalRow & {
  remaining: number | null;
  months_left: number | null;
  monthly_needed: number | null;
  from_month_end: number;
  done: boolean;
};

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
