// The home report. Read-only: homes with their accounts and value details.
import type { DatabaseSync } from 'node:sqlite';
import type { IReadonlyHomeReport } from '../interfaces/home-report.ts';
import type { HomeSummaryRow, HomeToRefresh } from '../types/home-report.ts';
import { Statement } from '../statement.ts';

export class HomeReport implements IReadonlyHomeReport {
  #homes: Statement<[], HomeSummaryRow>;
  #toRefresh: Statement<[], HomeToRefresh>;

  constructor(db: DatabaseSync) {
    this.#homes = new Statement(
      db,
      `
      SELECT a.account_id, a.name, a.balance_current, a.updated_at, h.address, h.property_type,
        h.auto_update, h.mortgage_account_id, h.bedrooms, h.bathrooms, h.square_footage, h.rentcast_facts, h.comparables,
        h.estimate_low, h.estimate_high, h.estimated_at, h.last_error
      FROM accounts a LEFT JOIN home_values h USING (account_id)
      WHERE a.type = 'other' AND a.subtype = 'property' ORDER BY a.name`,
    );
    this.#toRefresh = new Statement(
      db,
      `
      SELECT h.*, a.name FROM home_values h JOIN accounts a USING (account_id)
      WHERE h.auto_update = 1 AND h.address IS NOT NULL AND h.address != ''`,
    );
  }

  getHomesByName(): HomeSummaryRow[] {
    return this.#homes.all();
  }

  getHomesToRefresh(): HomeToRefresh[] {
    return this.#toRefresh.all();
  }
}
