// Savings goals: list them with what each needs per month, and add, change
// or delete them. The emergency fund is a goal that can't be deleted.
import { dataFor } from './db/index.ts';
import { badRequest, notFound } from './errors.js';

const getGoal = (db, id) => dataFor(db).goals.read.byId(Number(id));

// Runs inside openDatabase after the default categories (never while modules load).
export function seedEmergencyFund(db) {
  const { seed } = dataFor(db).goals;
  if (seed.emergencyFundCount() === 0) {
    seed.insertEmergencyFund();
  }
}

// Each goal with how much it needs per month to hit its date, from `month` (YYYY-MM).
export function listGoals(db, month) {
  const goals = dataFor(db).goals.read.all();
  const [y1, m1] = month.split('-').map(Number);
  const fromMonthEnd = dataFor(db).funds.goalAllocations;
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

export function createGoal(db, body = {}) {
  const { name, target_amount: target, target_date: date, saved_amount: saved = 0 } = body;
  if (typeof name !== 'string' || !name.trim()) throw badRequest('name is required');
  const id = dataFor(db).goals.edit.insert(
    name.trim(),
    target ? Number(target) : null,
    date || null,
    Number(saved) || 0,
  );
  return getGoal(db, id);
}

export function updateGoal(db, id, body = {}) {
  const goal = getGoal(db, id);
  if (!goal) throw notFound();
  const g = { ...goal };
  for (const key of ['name', 'target_amount', 'target_date', 'saved_amount']) {
    if (body[key] !== undefined) g[key] = body[key];
  }
  dataFor(db).goals.edit.update(
    String(g.name).trim(),
    g.target_amount === '' || g.target_amount == null ? null : Number(g.target_amount),
    g.target_date || null,
    Number(g.saved_amount) || 0,
    goal.id,
  );
  return getGoal(db, goal.id);
}

export function deleteGoal(db, id) {
  const goal = getGoal(db, id);
  if (goal?.is_emergency_fund) throw badRequest('The emergency fund cannot be deleted');
  dataFor(db).goals.edit.remove(Number(id));
  return Number(id);
}
