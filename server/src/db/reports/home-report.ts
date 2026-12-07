// The home report. Read-only: homes with their accounts and value details.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IReadonlyHomeReport } from '../interfaces/home-report.ts';
import type { HomeSummaryRow, HomeToRefresh } from '../types/home-report.ts';
import { rows } from '../rows.ts';

export class HomeReport implements IReadonlyHomeReport {
  #homes: StatementSync;
  #toRefresh: StatementSync;

  constructor(db: DatabaseSync) {
    this.#homes = db.prepare(`
      SELECT a.account_id, a.name, a.balance_current, a.updated_at, h.address, h.property_type,
        h.auto_update, h.mortgage_account_id, h.bedrooms, h.bathrooms, h.square_footage, h.rentcast_facts, h.comparables,
        h.estimate_low, h.estimate_high, h.estimated_at, h.last_error
      FROM accounts a LEFT JOIN home_values h USING (account_id)
      WHERE a.type = 'other' AND a.subtype = 'property' ORDER BY a.name`);
    this.#toRefresh = db.prepare(`
      SELECT h.*, a.name FROM home_values h JOIN accounts a USING (account_id)
      WHERE h.auto_update = 1 AND h.address IS NOT NULL AND h.address != ''`);
  }

  getHomesByName(): HomeSummaryRow[] {
    return rows<HomeSummaryRow>(this.#homes.all());
  }

  getHomesToRefresh(): HomeToRefresh[] {
    return rows<HomeToRefresh>(this.#toRefresh.all());
  }
}
