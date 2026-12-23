// The owed report. Read-only: parts of charges someone owes you, with their charge and what was paid.
import type { IReadonlyOwedReport } from '../interfaces/owed-report.ts';
import type { MonthOwed, OwedPart, Payback } from '../../../../shared/types/owed.ts';
import { COUNTED_PART, PAID_BACK, PAYS_BACK } from '../owed-sql.ts';
import { BaseReport } from './base-report.ts';

const OWED_PARTS = `
      SELECT s.id AS split_id, s.transaction_id, t.date, COALESCE(n.display_name, t.merchant_name, t.name) AS name,
        s.owed_by, s.amount, ROUND(${PAID_BACK}, 2) AS paid_back, ROUND(s.amount - ${PAID_BACK}, 2) AS remaining,
        s.owed_closed_on AS closed_on
      FROM transaction_splits s JOIN transactions t USING (transaction_id)
      LEFT JOIN transaction_notes n USING (transaction_id)
      WHERE s.owed_by IS NOT NULL`;

// An owed part's category rolled over in its charge's month: its balance has the money back already.
const ROLLED_OVER = '(c.rollover_since IS NOT NULL AND c.rollover_since <= substr(t.date, 1, 7))';

export class OwedReport extends BaseReport implements IReadonlyOwedReport {
  #open = this.db.prepare<[], OwedPart>(`${OWED_PARTS}
        AND s.owed_closed_on IS NULL AND t.hidden = 0 AND ROUND(s.amount - ${PAID_BACK}, 2) > 0
      ORDER BY t.date, s.transaction_id, s.sort_order, s.id`);
  #one = this.db.prepare<[splitId: number], OwedPart>(`${OWED_PARTS} AND s.id = ?`);
  #paybacks = this.db.prepare<{ transactionId: string }, Payback>(`
      SELECT p.id, p.split_id, s.owed_by, t.transaction_id AS charge_id,
        COALESCE(n.display_name, t.merchant_name, t.name) AS charge_name, t.date AS charge_date,
        p.transaction_id, COALESCE(mn.display_name, m.merchant_name, m.name) AS payment_name, p.amount,
        COALESCE(m.date, p.paid_on) AS date
      FROM paybacks p JOIN transaction_splits s ON s.id = p.split_id
      JOIN transactions t ON t.transaction_id = s.transaction_id
      LEFT JOIN transaction_notes n ON n.transaction_id = t.transaction_id
      LEFT JOIN transactions m ON m.transaction_id = p.transaction_id
      LEFT JOIN transaction_notes mn ON mn.transaction_id = m.transaction_id
      WHERE s.transaction_id = :transactionId OR p.transaction_id = :transactionId
      ORDER BY date, p.id`);

  #overspent = this.db.prepare<[], { transaction_id: string; excess: number }>(`
      SELECT t.transaction_id, ROUND(${PAYS_BACK} + t.amount, 2) AS excess FROM transactions t
      WHERE t.transaction_id IN (SELECT transaction_id FROM paybacks) AND ROUND(${PAYS_BACK} + t.amount, 2) > 0`);

  // A part a fund paid for isn't in the month's spending, so there is nothing to hold back.
  #held = this.db.prepare<{ from: string; to: string }, { held: number; in_rollover: number; still_owed: number }>(`
      SELECT COALESCE(SUM(held), 0) AS held, COALESCE(SUM(CASE WHEN rolled_over THEN held END), 0) AS in_rollover,
        COALESCE(SUM(still_owed), 0) AS still_owed
      FROM (
        SELECT s.amount - ${COUNTED_PART} AS held, ${ROLLED_OVER} AS rolled_over,
          CASE WHEN s.owed_closed_on IS NULL THEN MAX(0, s.amount - ${PAID_BACK}) ELSE 0 END AS still_owed
        FROM transactions t JOIN transaction_splits s USING (transaction_id) JOIN categories c ON c.id = s.category_id
        WHERE t.date BETWEEN :from AND :to AND t.hidden = 0 AND c.kind = 'expense'
          AND s.owed_by IS NOT NULL AND s.fund_id IS NULL)`);

  // A payment linked to a later charge counts in the charge's month: that is the month it was held back in.
  #paidBack = this.db.prepare<{ from: string; to: string }, { amount: number }>(`
      SELECT COALESCE(SUM(p.amount), 0) AS amount
      FROM paybacks p JOIN transactions m ON m.transaction_id = p.transaction_id
      JOIN transaction_splits s ON s.id = p.split_id
      JOIN transactions t ON t.transaction_id = s.transaction_id
      JOIN categories c ON c.id = s.category_id
      WHERE MAX(m.date, t.date) BETWEEN :from AND :to AND m.hidden = 0 AND t.hidden = 0
        AND c.kind = 'expense' AND s.fund_id IS NULL AND NOT ${ROLLED_OVER}`);

  getOpenOwedPartsOldestFirst(): OwedPart[] {
    return this.#open.all();
  }

  getOwedPart(splitId: number): OwedPart | undefined {
    return this.#one.get(splitId);
  }

  getPaybacksOfTransactionOldestFirst(transactionId: string): Payback[] {
    return this.#paybacks.all({ transactionId });
  }

  getOverspentPayments(): { transaction_id: string; excess: number }[] {
    return this.#overspent.all();
  }

  getMonthOwed(from: string, to: string): MonthOwed & { held_in_rollover: number } {
    const held = this.#held.getOrThrow({ from, to });
    return {
      held_back: held.held,
      paid_back: this.#paidBack.getOrThrow({ from, to }).amount,
      still_owed: held.still_owed,
      held_in_rollover: held.in_rollover,
    };
  }
}
