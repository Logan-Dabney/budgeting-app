// Savings goals: list them with what each needs per month, and add, change
// or delete them. The emergency fund is a goal that can't be deleted.
import { badRequest, notFound } from '../../utils/http-errors.ts';
import type { GoalRow } from '../../db/data/goals.ts';
import type { Data } from '../../db/index.ts';

/** A goal as the app sends it; numbers may arrive as strings. */
type GoalBody = {
  name?: string;
  target_amount?: number | string | null;
  target_date?: string | null;
  saved_amount?: number | string;
};

const getGoal = (data: Data, id) => data.goals.read.byId(Number(id));

// Each goal with how much it needs per month to hit its date, from `month` (YYYY-MM).
export function listGoals(data: Data, month) {
  const goals = data.goals.read.all();
  const [y1, m1] = month.split('-').map(Number);
  const fromMonthEnd = data.funds.goalAllocations;
  return goals.map((g) => {
    const gap = g.target_amount ? Math.max(0, g.target_amount - g.saved_amount) : null;
    let monthsLeft = null,
      monthly = null;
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
      from_month_end: fromMonthEnd.total(g.id),
      done: g.target_amount ? g.saved_amount >= g.target_amount : false,
    };
  });
}

export function createGoal(data: Data, body: GoalBody = {}) {
  const { name, target_amount: target, target_date: date, saved_amount: saved = 0 } = body;
  if (typeof name !== 'string' || !name.trim()) throw badRequest('name is required');
  const id = data.goals.edit.insert(name.trim(), target ? Number(target) : null, date || null, Number(saved) || 0);
  return getGoal(data, id);
}

export function updateGoal(data: Data, id, body: GoalBody = {}) {
  const goal = getGoal(data, id);
  if (!goal) throw notFound();
  // Values from the request body replace the saved ones, so they may be strings.
  const g: Omit<GoalRow, 'target_amount'> & { target_amount: number | string | null } = { ...goal };
  for (const key of ['name', 'target_amount', 'target_date', 'saved_amount']) {
    if (body[key] !== undefined) g[key] = body[key];
  }
  data.goals.edit.update(
    String(g.name).trim(),
    g.target_amount === '' || g.target_amount == null ? null : Number(g.target_amount),
    g.target_date || null,
    Number(g.saved_amount) || 0,
    goal.id,
  );
  return getGoal(data, goal.id);
}

export function deleteGoal(data: Data, id) {
  const goal = getGoal(data, id);
  if (goal?.is_emergency_fund) throw badRequest('The emergency fund cannot be deleted');
  data.goals.edit.remove(Number(id));
  return Number(id);
}
