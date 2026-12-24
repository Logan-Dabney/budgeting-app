// The home report. Read-only: homes with their accounts and value details.
import type { IReadonlyHomeReport } from '../interfaces/home-report.ts';
import type { HomeSummaryRow, HomeToRefresh } from '../types/home-report.ts';
import { BaseReport } from './base-report.ts';

export class HomeReport extends BaseReport implements IReadonlyHomeReport {
  #homes = this.db.prepare<[], HomeSummaryRow>(`
      SELECT a.account_id, a.name, a.balance_current, a.updated_at, h.address, h.property_type,
        h.auto_update, h.mortgage_account_id, h.bedrooms, h.bathrooms, h.square_footage, h.rentcast_facts, h.comparables,
        h.estimate_low, h.estimate_high, h.estimated_at, h.last_error
      FROM shared_accounts a LEFT JOIN home_values h USING (account_id)
      WHERE a.type = 'other' AND a.subtype = 'property' ORDER BY a.name`);
  // Also the private ones: who added one asked for it. Its name is only "Sam's private account".
  #toRefresh = this.db.prepare<[], HomeToRefresh>(`
      SELECT h.*, l.name, a.private_from IS NOT NULL AS is_private
      FROM home_values h JOIN accounts a USING (account_id) JOIN account_labels l USING (account_id)
      WHERE h.auto_update = 1 AND h.address IS NOT NULL AND h.address != ''`);

  getHomesByName(): HomeSummaryRow[] {
    return this.#homes.all();
  }

  getHomesToRefresh(): HomeToRefresh[] {
    return this.#toRefresh.all();
  }
}
