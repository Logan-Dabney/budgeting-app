// The month_budgets table. Statements run inside whatever transaction the caller has open.
import type { IMonthBudgetStore } from '../interfaces/month-budget-store.ts';
import { BaseStore } from './base-store.ts';

export class MonthBudgetStore extends BaseStore implements IMonthBudgetStore {
  #amount = this.db.prepare<{ month: string; categoryId: number }, { amount: number }>(
    'SELECT amount FROM month_budgets WHERE month = :month AND category_id = :categoryId',
  );
  #upsert = this.db.prepare<{
    month: string;
    categoryId: number;
    amount: number;
  }>(`INSERT INTO month_budgets (month, category_id, amount) VALUES (:month, :categoryId, :amount)
        ON CONFLICT(month, category_id) DO UPDATE SET amount = excluded.amount`);
  #insertIfMissing = this.db.prepare<{ month: string; categoryId: number; amount: number }>(
    `INSERT INTO month_budgets (month, category_id, amount) VALUES (:month, :categoryId, :amount)
        ON CONFLICT(month, category_id) DO NOTHING`,
  );
  #lower = this.db.prepare<{ month: string; categoryId: number; amount: number }>(
    'UPDATE month_budgets SET amount = MAX(0, amount - :amount) WHERE month = :month AND category_id = :categoryId',
  );

  getMonthBudgetAmount(month: string, categoryId: number): number | undefined {
    return this.#amount.get({ month, categoryId })?.amount;
  }

  upsertMonthBudget(month: string, categoryId: number, amount: number): void {
    this.#upsert.run({ month, categoryId, amount });
  }

  insertMonthBudgetIfMissing(month: string, categoryId: number, amount: number): void {
    this.#insertIfMissing.run({ month, categoryId, amount });
  }

  lowerMonthBudget(month: string, categoryId: number, amount: number): void {
    this.#lower.run({ month, categoryId, amount });
  }
}
