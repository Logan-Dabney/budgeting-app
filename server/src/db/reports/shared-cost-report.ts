// The shared cost report. Read-only: charges shared between the people who use the app, with the charge as
// it is now, and what they owe each other.
import type { IReadonlySharedCostReport } from '../interfaces/shared-cost-report.ts';
import type { LinkedSharedCost, ShareableCharge, SharedEntryRow } from '../types/shared-cost.ts';
import { HOUSEHOLD_PART } from '../owed-sql.ts';
import { BaseReport } from './base-report.ts';

const CHARGE_NAME = 'COALESCE(n.display_name, t.merchant_name, t.name)';

// A payment counts like a charge its payer paid and the other owes all of, so both add up the same way.
const ALL_ENTRIES = `
      SELECT paid_by, owed_by, amount FROM shared_costs
      UNION ALL SELECT from_id, to_id, amount FROM settle_ups`;

export class SharedCostReport extends BaseReport implements IReadonlySharedCostReport {
  #charge = this.db.prepare<[transactionId: string], ShareableCharge>(`
      SELECT t.transaction_id, ${CHARGE_NAME} AS name, t.date, ${HOUSEHOLD_PART} AS amount,
        a.person_id AS account_person_id, CASE WHEN a.private_from IS NOT NULL AND t.stays_shared = 0 THEN a.added_by END AS private_to,
        (c.kind IS NOT NULL AND c.kind != 'expense'
          AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.transaction_id)) AS not_spending
      FROM transactions t JOIN accounts a USING (account_id)
      LEFT JOIN categories c ON c.id = t.category_id
      LEFT JOIN transaction_notes n ON n.transaction_id = t.transaction_id
      WHERE t.transaction_id = ?`);
  #linked = this.db.prepare<[], LinkedSharedCost>(`
      SELECT x.*, ${CHARGE_NAME} AS charge_name, t.date AS charge_date, ${HOUSEHOLD_PART} AS charge_amount
      FROM shared_costs x JOIN transactions t USING (transaction_id)
      LEFT JOIN transaction_notes n ON n.transaction_id = t.transaction_id`);
  #balances = this.db.prepare<{ personId: number }, { person_id: number; balance: number }>(`
      WITH entries AS (${ALL_ENTRIES})
      SELECT person_id, ROUND(SUM(amount), 2) AS balance FROM (
        SELECT owed_by AS person_id, amount FROM entries WHERE paid_by = :personId
        UNION ALL SELECT paid_by, -amount FROM entries WHERE owed_by = :personId)
      GROUP BY person_id`);
  #entries = this.db.prepare<{ personId: number; otherId: number }, SharedEntryRow>(`
      SELECT 'cost' AS kind, x.id, COALESCE(${CHARGE_NAME}, x.name) AS name, COALESCE(t.date, x.date) AS date,
        x.transaction_id, x.paid_by, x.owed_by, t.amount AS charge_amount, x.amount, x.created_at
      FROM shared_costs x LEFT JOIN transactions t USING (transaction_id)
      LEFT JOIN transaction_notes n ON n.transaction_id = x.transaction_id
      WHERE (x.paid_by = :personId AND x.owed_by = :otherId) OR (x.paid_by = :otherId AND x.owed_by = :personId)
      UNION ALL
      SELECT 'payment', id, NULL, paid_on, NULL, from_id, to_id, NULL, amount, created_at
      FROM settle_ups WHERE (from_id = :personId AND to_id = :otherId) OR (from_id = :otherId AND to_id = :personId)
      ORDER BY date DESC, created_at DESC, kind DESC, id DESC`);

  getShareableCharge(transactionId: string): ShareableCharge | undefined {
    return this.#charge.get(transactionId);
  }

  getLinkedSharedCosts(): LinkedSharedCost[] {
    return this.#linked.all();
  }

  getBalancesWith(personId: number): { person_id: number; balance: number }[] {
    return this.#balances.all({ personId });
  }

  getEntriesBetweenNewestFirst(personId: number, otherId: number): SharedEntryRow[] {
    return this.#entries.all({ personId, otherId });
  }
}
