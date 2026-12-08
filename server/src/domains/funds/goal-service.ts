// Savings goals: list them with what each needs per month, and add, change
// or delete them. The emergency fund is a goal that can't be deleted.
import { badRequest, notFound } from '../../utils/http-errors.ts';
import { toNumberOrNull } from '../../utils/values.ts';
import type { GoalRow } from '../../db/types/goal.ts';
import type { IGoalStore } from '../../db/interfaces/goal-store.ts';
import type { IReadonlyAllocationStore } from '../../db/interfaces/allocation-store.ts';
import type { IGoalService } from './interfaces/goal-service.ts';
import type { GoalBody, GoalWithPace } from './types/goal.ts';

export class GoalService implements IGoalService {
  #goalStore: IGoalStore;
  #readonlyAllocationStore: IReadonlyAllocationStore;

  constructor({
    goalStore,
    readonlyAllocationStore,
  }: {
    goalStore: IGoalStore;
    readonlyAllocationStore: IReadonlyAllocationStore;
  }) {
    this.#goalStore = goalStore;
    this.#readonlyAllocationStore = readonlyAllocationStore;
  }

  #getGoal(id: unknown): GoalRow | undefined {
    return this.#goalStore.getGoalById(Number(id));
  }

  // Each goal with how much it needs per month to hit its date, from `month` (YYYY-MM).
  getGoals(month: string): GoalWithPace[] {
    const goals = this.#goalStore.getGoalsInDisplayOrder();
    const [y1, m1] = month.split('-').map(Number);
    return goals.map((g) => {
      const gap = g.target_amount ? Math.max(0, g.target_amount - g.saved_amount) : null;
      let monthsLeft: number | null = null,
        monthly: number | null = null;
      if (gap && g.target_date) {
        const [y2, m2] = g.target_date.split('-').map(Number);
        monthsLeft = Math.max(1, (y2 - y1) * 12 + (m2 - m1));
        monthly = Math.ceil(gap / monthsLeft);
      }
      return {
        ...g,
        remaining: gap,
        months_left: monthsLeft,
        monthly_needed: monthly,
        from_month_end: this.#readonlyAllocationStore.getGoalAllocationTotal(g.id),
        done: g.target_amount ? g.saved_amount >= g.target_amount : false,
      };
    });
  }

  createGoal(body: GoalBody = {}): GoalRow {
    const { name, target_amount: target, target_date: date, saved_amount: saved = 0 } = body;
    if (typeof name !== 'string' || !name.trim()) throw badRequest('name is required');
    const id = this.#goalStore.insertGoal({
      name: name.trim(),
      target_amount: target ? Number(target) : null,
      target_date: date || null,
      saved_amount: Number(saved) || 0,
    });
    return this.#getGoal(id)!; // the row just inserted
  }

  updateGoal(id: unknown, body: GoalBody = {}): GoalRow {
    const goal = this.#getGoal(id);
    if (!goal) throw notFound();
    // Values from the request body replace the saved ones, so they may be strings.
    const name = body.name !== undefined ? body.name : goal.name;
    const target = body.target_amount !== undefined ? body.target_amount : goal.target_amount;
    const date = body.target_date !== undefined ? body.target_date : goal.target_date;
    const saved = body.saved_amount !== undefined ? body.saved_amount : goal.saved_amount;
    this.#goalStore.updateGoal(goal.id, {
      name: String(name).trim(),
      target_amount: toNumberOrNull(target),
      target_date: date || null,
      saved_amount: Number(saved) || 0,
    });
    return this.#getGoal(goal.id)!; // the row just read and updated
  }

  deleteGoal(id: unknown): number {
    const goal = this.#getGoal(id);
    if (goal?.is_emergency_fund) throw badRequest('The emergency fund cannot be deleted');
    this.#goalStore.deleteGoal(Number(id));
    return Number(id);
  }
}
