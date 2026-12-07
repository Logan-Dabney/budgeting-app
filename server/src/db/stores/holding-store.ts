// The holdings table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { IHoldingStore } from '../interfaces/holding-store.ts';
import type { HoldingRow, SyncedHolding } from '../types/holding.ts';
import { Statement } from '../statement.ts';

export class HoldingStore implements IHoldingStore {
  #all: Statement<[], HoldingRow>;
  #deleteOfAccount: Statement<[accountId: string]>;
  #insert: Statement<SyncedHolding>;

  constructor(db: DatabaseSync) {
    this.#all = new Statement(db, 'SELECT * FROM holdings');
    this.#deleteOfAccount = new Statement(db, 'DELETE FROM holdings WHERE account_id = ?');
    this.#insert = new Statement(
      db,
      `
      INSERT INTO holdings (account_id, security_id, ticker, name, security_type, quantity,
        institution_price, institution_value, cost_basis, iso_currency_code)
      VALUES (:account_id, :security_id, :ticker, :name, :security_type, :quantity,
        :institution_price, :institution_value, :cost_basis, :iso_currency_code)`,
    );
  }

  getAllHoldings(): HoldingRow[] {
    return this.#all.all();
  }

  deleteHoldingsOfAccount(accountId: string): void {
    this.#deleteOfAccount.run(accountId);
  }

  insertHolding(holding: SyncedHolding): void {
    this.#insert.run({
      account_id: holding.account_id,
      security_id: holding.security_id,
      ticker: holding.ticker,
      name: holding.name,
      security_type: holding.security_type,
      quantity: holding.quantity,
      institution_price: holding.institution_price,
      institution_value: holding.institution_value,
      cost_basis: holding.cost_basis,
      iso_currency_code: holding.iso_currency_code,
    });
  }
}
