// The month_budgets table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { IMonthBudgetStore } from '../interfaces/month-budget-store.ts';
import { Statement } from '../statement.ts';

export class MonthBudgetStore implements IMonthBudgetStore {
  #amount: Statement<{ month: string; categoryId: number }, { amount: number }>;
  #upsert: Statement<{ month: string; categoryId: number; amount: number }>;
  #lower: Statement<{ month: string; categoryId: number; amount: number }>;

  constructor(db: DatabaseSync) {
    this.#amount = new Statement(
      db,
      'SELECT amount FROM month_budgets WHERE month = :month AND category_id = :categoryId',
    );
    this.#upsert = new Statement(
      db,
      `INSERT INTO month_budgets (month, category_id, amount) VALUES (:month, :categoryId, :amount)
        ON CONFLICT(month, category_id) DO UPDATE SET amount = excluded.amount`,
    );
    this.#lower = new Statement(
      db,
      'UPDATE month_budgets SET amount = amount - :amount WHERE month = :month AND category_id = :categoryId',
    );
  }

  getMonthBudgetAmount(month: string, categoryId: number): number | undefined {
    return this.#amount.get({ month, categoryId })?.amount;
  }

  upsertMonthBudget(month: string, categoryId: number, amount: number): void {
    this.#upsert.run({ month, categoryId, amount });
  }

  lowerMonthBudget(month: string, categoryId: number, amount: number): void {
    this.#lower.run({ month, categoryId, amount });
  }
}
