// The funds table. Statements run inside whatever transaction the caller has open.
import type { IFundStore } from '../interfaces/fund-store.ts';
import type { FundRow, FundFields } from '../types/fund.ts';
import { UsesDatabase } from '../database.ts';

export class FundStore extends UsesDatabase implements IFundStore {
  #exists = this.db.prepare<[id: number]>('SELECT 1 FROM funds WHERE id = ?');
  #byId = this.db.prepare<[id: number], FundRow>('SELECT * FROM funds WHERE id = ?');
  #groupIds = this.db.prepare<[id: number], { id: number }>('SELECT id FROM funds WHERE parent_id = ?');
  #inDisplayOrder = this.db.prepare<[], FundRow>(
    'SELECT * FROM funds ORDER BY parent_id IS NOT NULL, sort_order, name',
  );
  #insert = this.db
    .prepare<FundFields>(`INSERT INTO funds (name, emoji, parent_id, target_amount, due_date, repeat_months, monthly_amount, starting_balance)
        VALUES (:name, :emoji, :parent_id, :target_amount, :due_date, :repeat_months, :monthly_amount, :starting_balance)`);
  #update = this.db.prepare<
    FundFields & { id: number }
  >(`UPDATE funds SET name = :name, emoji = :emoji, parent_id = :parent_id, target_amount = :target_amount,
        due_date = :due_date, repeat_months = :repeat_months, monthly_amount = :monthly_amount,
        starting_balance = :starting_balance
        WHERE id = :id`);
  // The ids arrive as one JSON list, so one statement serves any number of them.
  #deleteAll = this.db.prepare<[ids: string]>('DELETE FROM funds WHERE id IN (SELECT value FROM json_each(?))');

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
