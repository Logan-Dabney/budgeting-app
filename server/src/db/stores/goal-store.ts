// The goals table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IGoalStore } from '../interfaces/goal-store.ts';
import type { GoalRow, GoalFields } from '../types/goal.ts';
import { row, rows } from '../rows.ts';

export class GoalStore implements IGoalStore {
  #byId: StatementSync;
  #inDisplayOrder: StatementSync;
  #emergencyFund: StatementSync;
  #countEmergencyFunds: StatementSync;
  #unfinished: StatementSync;
  #insert: StatementSync;
  #update: StatementSync;
  #delete: StatementSync;
  #credit: StatementSync;
  #debit: StatementSync;
  #insertEmergencyFund: StatementSync;

  constructor(db: DatabaseSync) {
    this.#byId = db.prepare('SELECT * FROM goals WHERE id = ?');
    this.#inDisplayOrder = db.prepare(
      'SELECT * FROM goals ORDER BY is_emergency_fund DESC, target_date IS NULL, target_date, id',
    );
    this.#emergencyFund = db.prepare('SELECT * FROM goals WHERE is_emergency_fund = 1');
    this.#countEmergencyFunds = db.prepare('SELECT COUNT(*) AS n FROM goals WHERE is_emergency_fund = 1');
    this.#unfinished = db.prepare(`
      SELECT * FROM goals WHERE is_emergency_fund = 0 AND target_amount > saved_amount
      ORDER BY target_date IS NULL, target_date`);
    this.#insert = db.prepare(
      `INSERT INTO goals (name, target_amount, target_date, saved_amount)
        VALUES (:name, :target_amount, :target_date, :saved_amount)`,
    );
    this.#update = db.prepare(
      `UPDATE goals SET name = :name, target_amount = :target_amount, target_date = :target_date,
        saved_amount = :saved_amount
        WHERE id = :id`,
    );
    this.#delete = db.prepare('DELETE FROM goals WHERE id = ?');
    this.#credit = db.prepare('UPDATE goals SET saved_amount = saved_amount + :amount WHERE id = :id');
    this.#debit = db.prepare('UPDATE goals SET saved_amount = saved_amount - :amount WHERE id = :id');
    this.#insertEmergencyFund = db.prepare("INSERT INTO goals (name, is_emergency_fund) VALUES ('Emergency fund', 1)");
  }

  getGoalById(id: number): GoalRow | undefined {
    return row<GoalRow>(this.#byId.get(id));
  }

  getGoalsInDisplayOrder(): GoalRow[] {
    return rows<GoalRow>(this.#inDisplayOrder.all());
  }

  getEmergencyFund(): GoalRow | undefined {
    return row<GoalRow>(this.#emergencyFund.get());
  }

  countEmergencyFunds(): number {
    return this.#countEmergencyFunds.get().n as number;
  }

  getUnfinishedGoalsByTargetDate(): GoalRow[] {
    return rows<GoalRow>(this.#unfinished.all());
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
