// The shared_costs table. Statements run inside whatever transaction the caller has open.
import type { ISharedCostStore } from '../interfaces/shared-cost-store.ts';
import type { NewSharedCost, SharedCostFit, SharedCostRow } from '../types/shared-cost.ts';
import { BaseStore } from './base-store.ts';

export class SharedCostStore extends BaseStore implements ISharedCostStore {
  #byId = this.db.prepare<[id: number], SharedCostRow>('SELECT * FROM shared_costs WHERE id = ?');
  #ofTransaction = this.db.prepare<[transactionId: string], SharedCostRow>(
    'SELECT * FROM shared_costs WHERE transaction_id = ?',
  );
  // The ids arrive as one JSON list.
  #ofTransactions = this.db.prepare<[transactionIds: string], SharedCostRow>(
    'SELECT * FROM shared_costs WHERE transaction_id IN (SELECT value FROM json_each(?))',
  );
  #upsert = this.db.prepare<NewSharedCost>(`
      INSERT INTO shared_costs (transaction_id, name, date, paid_by, owed_by, percent, fixed_amount, amount)
      VALUES (:transaction_id, :name, :date, :paid_by, :owed_by, :percent, :fixed_amount, :amount)
      ON CONFLICT(transaction_id) DO UPDATE SET name = excluded.name, date = excluded.date,
        paid_by = excluded.paid_by, owed_by = excluded.owed_by, percent = excluded.percent,
        fixed_amount = excluded.fixed_amount, amount = excluded.amount`);
  #setFit = this.db.prepare<SharedCostFit>(
    'UPDATE shared_costs SET name = :name, date = :date, amount = :amount WHERE id = :id',
  );
  #delete = this.db.prepare<[id: number]>('DELETE FROM shared_costs WHERE id = ?');
  #deleteOfTransaction = this.db.prepare<[transactionId: string]>('DELETE FROM shared_costs WHERE transaction_id = ?');
  #move = this.db.prepare<{ fromId: string; toId: string }>(
    'UPDATE OR IGNORE shared_costs SET transaction_id = :toId WHERE transaction_id = :fromId',
  );

  getSharedCostById(id: number): SharedCostRow | undefined {
    return this.#byId.get(id);
  }

  getSharedCostOfTransaction(transactionId: string): SharedCostRow | undefined {
    return this.#ofTransaction.get(transactionId);
  }

  getSharedCostsOfTransactions(transactionIds: string[]): SharedCostRow[] {
    return this.#ofTransactions.all(JSON.stringify(transactionIds));
  }

  upsertSharedCost(cost: NewSharedCost): void {
    this.#upsert.run({
      transaction_id: cost.transaction_id,
      name: cost.name,
      date: cost.date,
      paid_by: cost.paid_by,
      owed_by: cost.owed_by,
      percent: cost.percent,
      fixed_amount: cost.fixed_amount,
      amount: cost.amount,
    });
  }

  setSharedCostFit(fit: SharedCostFit): void {
    this.#setFit.run({ id: fit.id, name: fit.name, date: fit.date, amount: fit.amount });
  }

  deleteSharedCost(id: number): void {
    this.#delete.run(id);
  }

  deleteSharedCostOfTransaction(transactionId: string): void {
    this.#deleteOfTransaction.run(transactionId);
  }

  moveSharedCostToTransaction(fromId: string, toId: string): void {
    this.#move.run({ fromId, toId });
  }
}
