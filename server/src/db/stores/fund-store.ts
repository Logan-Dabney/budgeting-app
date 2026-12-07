// The funds table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { IFundStore } from '../interfaces/fund-store.ts';
import type { FundRow, FundFields } from '../types/fund.ts';
import { Statement } from '../statement.ts';

export class FundStore implements IFundStore {
  #exists: Statement<[id: number]>;
  #byId: Statement<[id: number], FundRow>;
  #groupIds: Statement<[id: number], { id: number }>;
  #inDisplayOrder: Statement<[], FundRow>;
  #insert: Statement<FundFields>;
  #update: Statement<FundFields & { id: number }>;
  #deleteAll: Statement<[ids: string]>;

  constructor(db: DatabaseSync) {
    this.#exists = new Statement(db, 'SELECT 1 FROM funds WHERE id = ?');
    this.#byId = new Statement(db, 'SELECT * FROM funds WHERE id = ?');
    this.#groupIds = new Statement(db, 'SELECT id FROM funds WHERE parent_id = ?');
    this.#inDisplayOrder = new Statement(db, 'SELECT * FROM funds ORDER BY parent_id IS NOT NULL, sort_order, name');
    this.#insert = new Statement(
      db,
      `INSERT INTO funds (name, emoji, parent_id, target_amount, due_date, repeat_months, monthly_amount, starting_balance)
        VALUES (:name, :emoji, :parent_id, :target_amount, :due_date, :repeat_months, :monthly_amount, :starting_balance)`,
    );
    this.#update = new Statement(
      db,
      `UPDATE funds SET name = :name, emoji = :emoji, parent_id = :parent_id, target_amount = :target_amount,
        due_date = :due_date, repeat_months = :repeat_months, monthly_amount = :monthly_amount,
        starting_balance = :starting_balance
        WHERE id = :id`,
    );
    // The ids arrive as one JSON list, so one statement serves any number of them.
    this.#deleteAll = new Statement(db, 'DELETE FROM funds WHERE id IN (SELECT value FROM json_each(?))');
  }

  hasFund(id: number): boolean {
    return Boolean(this.#exists.get(id));
  }

  getFundById(id: number): FundRow | undefined {
    return this.#byId.get(id);
  }

  getFundGroupIds(id: number): number[] {
    return this.#groupIds.all(id).map((g) => g.id);
  }

  getFundsInDisplayOrder(): FundRow[] {
    return this.#inDisplayOrder.all();
  }

  insertFund(fund: FundFields): number {
    return Number(this.#insert.run(fundValues(fund)).lastInsertRowid);
  }

  updateFund(id: number, fund: FundFields): void {
    this.#update.run({ id, ...fundValues(fund) });
  }

  deleteFunds(ids: number[]): void {
    this.#deleteAll.run(JSON.stringify(ids));
  }
}

// Exactly the columns a fund edit saves (named values bind NULL for a missing
// key without a word, and throw on an extra one).
function fundValues(fund: FundFields) {
  return {
    name: fund.name,
    emoji: fund.emoji,
    parent_id: fund.parent_id,
    target_amount: fund.target_amount,
    due_date: fund.due_date,
    repeat_months: fund.repeat_months,
    monthly_amount: fund.monthly_amount,
    starting_balance: fund.starting_balance,
  };
}
