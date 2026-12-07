// The shapes GoalService takes and returns (../interfaces/goal-service.ts).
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
