// The settle_ups table. Statements run inside whatever transaction the caller has open.
import type { ISettleUpStore } from '../interfaces/settle-up-store.ts';
import type { NewSettleUp, SettleUpRow } from '../types/shared-cost.ts';
import { BaseStore } from './base-store.ts';

export class SettleUpStore extends BaseStore implements ISettleUpStore {
  #byId = this.db.prepare<[id: number], SettleUpRow>('SELECT * FROM settle_ups WHERE id = ?');
  #insert = this.db.prepare<NewSettleUp, SettleUpRow>(
    'INSERT INTO settle_ups (from_id, to_id, amount, paid_on) VALUES (:from_id, :to_id, :amount, :paid_on) RETURNING *',
  );
  #delete = this.db.prepare<[id: number]>('DELETE FROM settle_ups WHERE id = ?');

  getSettleUpById(id: number): SettleUpRow | undefined {
    return this.#byId.get(id);
  }

  insertSettleUp(payment: NewSettleUp): SettleUpRow {
    return this.#insert.get({
      from_id: payment.from_id,
      to_id: payment.to_id,
      amount: payment.amount,
      paid_on: payment.paid_on,
    })!; // RETURNING always gives the row
  }

  deleteSettleUp(id: number): void {
    this.#delete.run(id);
  }
}
