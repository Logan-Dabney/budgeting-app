// The goals table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { IGoalStore } from '../interfaces/goal-store.ts';
import type { GoalRow, GoalFields } from '../types/goal.ts';
import { Statement } from '../statement.ts';

export class GoalStore implements IGoalStore {
  #byId: Statement<[id: number], GoalRow>;
  #inDisplayOrder: Statement<[], GoalRow>;
  #emergencyFund: Statement<[], GoalRow>;
  #countEmergencyFunds: Statement<[], { n: number }>;
  #unfinished: Statement<[], GoalRow>;
  #insert: Statement<GoalFields>;
  #update: Statement<GoalFields & { id: number }>;
  #delete: Statement<[id: number]>;
  #credit: Statement<{ id: number | string; amount: number }>;
  #debit: Statement<{ id: number | string; amount: number }>;
  #insertEmergencyFund: Statement;

  constructor(db: DatabaseSync) {
    this.#byId = new Statement(db, 'SELECT * FROM goals WHERE id = ?');
    this.#inDisplayOrder = new Statement(
      db,
      'SELECT * FROM goals ORDER BY is_emergency_fund DESC, target_date IS NULL, target_date, id',
    );
    this.#emergencyFund = new Statement(db, 'SELECT * FROM goals WHERE is_emergency_fund = 1');
    this.#countEmergencyFunds = new Statement(db, 'SELECT COUNT(*) AS n FROM goals WHERE is_emergency_fund = 1');
    this.#unfinished = new Statement(
      db,
      `
      SELECT * FROM goals WHERE is_emergency_fund = 0 AND target_amount > saved_amount
      ORDER BY target_date IS NULL, target_date`,
    );
    this.#insert = new Statement(
      db,
      `INSERT INTO goals (name, target_amount, target_date, saved_amount)
        VALUES (:name, :target_amount, :target_date, :saved_amount)`,
    );
    this.#update = new Statement(
      db,
      `UPDATE goals SET name = :name, target_amount = :target_amount, target_date = :target_date,
        saved_amount = :saved_amount
        WHERE id = :id`,
    );
    this.#delete = new Statement(db, 'DELETE FROM goals WHERE id = ?');
    this.#credit = new Statement(db, 'UPDATE goals SET saved_amount = saved_amount + :amount WHERE id = :id');
    this.#debit = new Statement(db, 'UPDATE goals SET saved_amount = saved_amount - :amount WHERE id = :id');
    this.#insertEmergencyFund = new Statement(
      db,
      "INSERT INTO goals (name, is_emergency_fund) VALUES ('Emergency fund', 1)",
    );
  }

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
    return this.#countEmergencyFunds.get().n;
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
