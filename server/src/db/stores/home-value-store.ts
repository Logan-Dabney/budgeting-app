// The home_values table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { IHomeValueStore } from '../interfaces/home-value-store.ts';
import type { HomeValueRow, HomeDetailFields, HomeEstimate } from '../types/home-value.ts';
import { Statement } from '../statement.ts';

export class HomeValueStore implements IHomeValueStore {
  #byAccount: Statement<[accountId: string], HomeValueRow>;
  #upsertDetails: Statement<HomeDetailFields & { account_id: string }>;
  #clearEstimate: Statement<[accountId: string]>;
  #setEstimate: Statement<HomeEstimate & { account_id: string }>;
  #setError: Statement<{ account_id: string; attempted_at: string; error: string }>;
  #delete: Statement<[accountId: string]>;

  constructor(db: DatabaseSync) {
    this.#byAccount = new Statement(db, 'SELECT * FROM home_values WHERE account_id = ?');
    this.#upsertDetails = new Statement(
      db,
      `
      INSERT INTO home_values (account_id, address, property_type, auto_update, mortgage_account_id,
        bedrooms, bathrooms, square_footage)
      VALUES (:account_id, :address, :property_type, :auto_update, :mortgage_account_id,
        :bedrooms, :bathrooms, :square_footage)
      ON CONFLICT(account_id) DO UPDATE SET address = excluded.address, property_type = excluded.property_type,
        auto_update = excluded.auto_update, mortgage_account_id = excluded.mortgage_account_id,
        bedrooms = excluded.bedrooms, bathrooms = excluded.bathrooms, square_footage = excluded.square_footage`,
    );
    this.#clearEstimate = new Statement(
      db,
      `
      UPDATE home_values SET estimate_low = NULL, estimate_high = NULL, estimated_at = NULL,
        last_attempt_at = NULL, last_error = NULL WHERE account_id = ?`,
    );
    this.#setEstimate = new Statement(
      db,
      `
      UPDATE home_values SET estimate_low = :estimate_low, estimate_high = :estimate_high,
        estimated_at = :estimated_at, last_attempt_at = :last_attempt_at, last_error = NULL,
        rentcast_facts = :rentcast_facts, comparables = :comparables
      WHERE account_id = :account_id`,
    );
    this.#setError = new Statement(
      db,
      'UPDATE home_values SET last_attempt_at = :attempted_at, last_error = :error WHERE account_id = :account_id',
    );
    this.#delete = new Statement(db, 'DELETE FROM home_values WHERE account_id = ?');
  }

  getHomeValue(accountId: string): HomeValueRow | undefined {
    return this.#byAccount.get(accountId);
  }

  upsertHomeDetails(accountId: string, details: HomeDetailFields): void {
    this.#upsertDetails.run({
      account_id: accountId,
      address: details.address,
      property_type: details.property_type,
      auto_update: details.auto_update,
      mortgage_account_id: details.mortgage_account_id,
      bedrooms: details.bedrooms,
      bathrooms: details.bathrooms,
      square_footage: details.square_footage,
    });
  }

  clearHomeEstimate(accountId: string): void {
    this.#clearEstimate.run(accountId);
  }

  setHomeEstimate(accountId: string, estimate: HomeEstimate): void {
    this.#setEstimate.run({
      account_id: accountId,
      estimate_low: estimate.estimate_low,
      estimate_high: estimate.estimate_high,
      estimated_at: estimate.estimated_at,
      last_attempt_at: estimate.last_attempt_at,
      rentcast_facts: estimate.rentcast_facts,
      comparables: estimate.comparables,
    });
  }

  setHomeValueError(accountId: string, attemptedAt: string, error: string): void {
    this.#setError.run({ account_id: accountId, attempted_at: attemptedAt, error });
  }

  deleteHomeValue(accountId: string): void {
    this.#delete.run(accountId);
  }
}
