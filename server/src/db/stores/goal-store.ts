// The goals table. Statements run inside whatever transaction the caller has open.
import type { IGoalStore } from '../interfaces/goal-store.ts';
import type { GoalRow, GoalFields } from '../types/goal.ts';
import { BaseStore } from './base-store.ts';

export class GoalStore extends BaseStore implements IGoalStore {
  #byId = this.db.prepare<[id: number], GoalRow>('SELECT * FROM goals WHERE id = ?');
  #inDisplayOrder = this.db.prepare<[], GoalRow>(
    'SELECT * FROM goals ORDER BY is_emergency_fund DESC, target_date IS NULL, target_date, id',
  );
  #emergencyFund = this.db.prepare<[], GoalRow>('SELECT * FROM goals WHERE is_emergency_fund = 1');
  #countEmergencyFunds = this.db.prepare<[], { n: number }>(
    'SELECT COUNT(*) AS n FROM goals WHERE is_emergency_fund = 1',
  );
  #unfinished = this.db.prepare<[], GoalRow>(`
      SELECT * FROM goals WHERE is_emergency_fund = 0 AND target_amount > saved_amount
      ORDER BY target_date IS NULL, target_date`);
  #insert = this.db.prepare<GoalFields>(`INSERT INTO goals (name, target_amount, target_date, saved_amount)
        VALUES (:name, :target_amount, :target_date, :saved_amount)`);
  #update = this.db.prepare<
    GoalFields & { id: number }
  >(`UPDATE goals SET name = :name, target_amount = :target_amount, target_date = :target_date,
        saved_amount = :saved_amount
        WHERE id = :id`);
  #delete = this.db.prepare<[id: number]>('DELETE FROM goals WHERE id = ?');
  #credit = this.db.prepare<{ id: number | string; amount: number }>(
    'UPDATE goals SET saved_amount = saved_amount + :amount WHERE id = :id',
  );
  #debit = this.db.prepare<{ id: number | string; amount: number }>(
    'UPDATE goals SET saved_amount = saved_amount - :amount WHERE id = :id',
  );
  #insertEmergencyFund = this.db.prepare("INSERT INTO goals (name, is_emergency_fund) VALUES ('Emergency fund', 1)");

  getGoalById(id: number): GoalRow | undefined {
    return this.#byId.get(id);
  }

  getGoalsInDisplayOrder(): GoalRow[] {
    return this.#inDisplayOrder.all();
  }

  getEmergencyFund(): GoalRow | undefined {
    return this.#emergencyFund.get();
  }

  countEmergencyFunds(): number {
    return this.#countEmergencyFunds.getAggregate().n;
  }

  getUnfinishedGoalsByTargetDate(): GoalRow[] {
    return this.#unfinished.all();
  }

  insertGoal(goal: GoalFields): number {
    return Number(this.#insert.run(goalValues(goal)).lastInsertRowid);
  }

  updateGoal(id: number, goal: GoalFields): void {
    this.#update.run({ id, ...goalValues(goal) });
  }

  deleteGoal(id: number): void {
    this.#delete.run(id);
  }

  creditGoal(id: number | string, amount: number): void {
    this.#credit.run({ id, amount });
  }

  debitGoal(id: number | string, amount: number): void {
    this.#debit.run({ id, amount });
  }

  insertEmergencyFund(): void {
    this.#insertEmergencyFund.run();
  }
}

// Exactly the columns a goal edit saves.
function goalValues(goal: GoalFields) {
  return {
    name: goal.name,
    target_amount: goal.target_amount,
    target_date: goal.target_date,
    saved_amount: goal.saved_amount,
  };
}
