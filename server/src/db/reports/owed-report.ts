// The owed report. Read-only: parts of charges someone owes you, with their charge and what was paid.
import type { IReadonlyOwedReport } from '../interfaces/owed-report.ts';
import type { MonthOwed, OwedPart, Payback } from '../../../../shared/types/owed.ts';
import type { OwedPartWithMoneyIn } from '../types/owed-report.ts';
import { COUNTED_PART, PAID_BACK, PAYS_BACK } from '../owed-sql.ts';
import { SEES_ACCOUNT } from '../privacy-sql.ts';
import { BaseReport } from './base-report.ts';

// `transactions`: the table, or the view of what everyone sees.
const selectOwedParts = (transactions: 'transactions' | 'shared_transactions') => `
      SELECT s.id AS split_id, s.transaction_id, t.date, COALESCE(n.display_name, t.merchant_name, t.name) AS name,
        s.owed_by, s.amount, ROUND(${PAID_BACK}, 2) AS paid_back, ROUND(s.amount - ${PAID_BACK}, 2) AS remaining,
        s.owed_closed_on AS closed_on
      FROM transaction_splits s JOIN ${transactions} t USING (transaction_id)
      LEFT JOIN transaction_notes n USING (transaction_id)
      WHERE s.owed_by IS NOT NULL`;

// A charge and the payment for it can be in different accounts, so each is looked up on its own.
const seesTransaction = (row: 't' | 'm') => `(
          EXISTS (SELECT 1 FROM accounts a WHERE a.account_id = ${row}.account_id AND ${SEES_ACCOUNT})
          OR EXISTS (SELECT 1 FROM shared_transactions v WHERE v.transaction_id = ${row}.transaction_id))`;

// An owed part's category rolled over in its charge's month: its balance has the money back already.
const ROLLED_OVER = '(c.rollover_since IS NOT NULL AND c.rollover_since <= substr(t.date, 1, 7))';

const SHARED_PARTS = selectOwedParts('shared_transactions');
const OPEN_PARTS = `${SHARED_PARTS}
        AND s.owed_closed_on IS NULL AND t.hidden = 0 AND ROUND(s.amount - ${PAID_BACK}, 2) > 0`;

export class OwedReport extends BaseReport implements IReadonlyOwedReport {
  #open = this.db.prepare<[], OwedPart>(`${OPEN_PARTS}
      ORDER BY t.date, s.transaction_id, s.sort_order, s.id`);
  #settled = this.db.prepare<[limit: number], OwedPart>(`${SHARED_PARTS}
        AND t.hidden = 0 AND (s.owed_closed_on IS NOT NULL OR ROUND(s.amount - ${PAID_BACK}, 2) <= 0)
      ORDER BY t.date DESC, s.transaction_id, s.sort_order, s.id LIMIT ?`);
  #one = this.db.prepare<[splitId: number], OwedPart>(`${selectOwedParts('transactions')} AND s.id = ?`);
  #paybacks = this.db.prepare<{ transactionId: string; viewerId: number }, Payback>(`
      SELECT p.id, p.split_id, s.owed_by, t.transaction_id AS charge_id,
        COALESCE(n.display_name, t.merchant_name, t.name) AS charge_name, t.date AS charge_date,
        p.transaction_id, COALESCE(mn.display_name, m.merchant_name, m.name) AS payment_name, p.amount,
        COALESCE(m.date, p.paid_on) AS date
      FROM paybacks p JOIN transaction_splits s ON s.id = p.split_id
      JOIN transactions t ON t.transaction_id = s.transaction_id
      LEFT JOIN transaction_notes n ON n.transaction_id = t.transaction_id
      LEFT JOIN transactions m ON m.transaction_id = p.transaction_id
      LEFT JOIN transaction_notes mn ON mn.transaction_id = m.transaction_id
      WHERE (s.transaction_id = :transactionId OR p.transaction_id = :transactionId)
        AND ${seesTransaction('t')} AND (p.transaction_id IS NULL OR ${seesTransaction('m')})
      ORDER BY date, p.id`);

  // MATERIALIZED: without it SQLite looks for the open parts again for every payment, which takes seconds on
  // years of transactions.
  #moneyIn = this.db.prepare<{ days: string }, OwedPartWithMoneyIn>(`
      WITH owed AS MATERIALIZED (${OPEN_PARTS}),
      money_in AS (
        SELECT t.transaction_id, t.date, COALESCE(n.display_name, t.merchant_name, t.name) AS name,
          COALESCE(n.display_name, '') || ' ' || COALESCE(t.merchant_name, '') || ' ' || t.name AS words,
          a.name AS account_name, a.type AS account_type, c.kind AS category_kind,
          -t.amount AS amount, ROUND(-t.amount - ${PAYS_BACK}, 2) AS unused
        FROM shared_transactions t JOIN account_labels a USING (account_id)
        LEFT JOIN categories c ON c.id = t.category_id
        LEFT JOIN transaction_notes n ON n.transaction_id = t.transaction_id
        WHERE t.amount < 0 AND t.pending = 0 AND t.hidden = 0
          AND t.date >= (SELECT date(MIN(date), :days) FROM owed)
          AND NOT EXISTS (SELECT 1 FROM transaction_splits x WHERE x.transaction_id = t.transaction_id)
      )
      SELECT o.split_id, o.owed_by, o.name AS charge_name, o.date AS charge_date, o.remaining,
        m.transaction_id, m.name AS payment_name, m.date AS payment_date, m.amount AS payment_amount, m.account_name, m.account_type,
        m.category_kind, m.words AS payment_words, m.unused
      FROM owed o JOIN money_in m ON m.date >= date(o.date, :days)
      WHERE m.unused > 0
        AND NOT EXISTS (SELECT 1 FROM paybacks p WHERE p.split_id = o.split_id AND p.transaction_id = m.transaction_id)
      ORDER BY o.date, o.split_id, m.date, m.transaction_id`);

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
        FROM shared_transactions t JOIN transaction_splits s USING (transaction_id) JOIN categories c ON c.id = s.category_id
        WHERE t.date BETWEEN :from AND :to AND t.hidden = 0 AND c.kind = 'expense'
          AND s.owed_by IS NOT NULL AND s.fund_id IS NULL)`);

  // A payment linked to a later charge counts in the charge's month: that is the month it was held back in.
  #paidBack = this.db.prepare<{ from: string; to: string }, { amount: number }>(`
      SELECT COALESCE(SUM(p.amount), 0) AS amount
      FROM paybacks p JOIN shared_transactions m ON m.transaction_id = p.transaction_id
      JOIN transaction_splits s ON s.id = p.split_id
      JOIN shared_transactions t ON t.transaction_id = s.transaction_id
      JOIN categories c ON c.id = s.category_id
      WHERE MAX(m.date, t.date) BETWEEN :from AND :to AND m.hidden = 0 AND t.hidden = 0
        AND c.kind = 'expense' AND s.fund_id IS NULL AND NOT ${ROLLED_OVER}`);

  getOpenOwedPartsOldestFirst(): OwedPart[] {
    return this.#open.all();
  }

  getSettledOwedPartsNewestFirst(limit: number): OwedPart[] {
    return this.#settled.all(limit);
  }

  getOwedPart(splitId: number): OwedPart | undefined {
    return this.#one.get(splitId);
  }

  getPaybacksOfTransactionOldestFirst(transactionId: string, viewerId: number): Payback[] {
    return this.#paybacks.all({ transactionId, viewerId });
  }

  getOpenPartsWithMoneyIn(daysBefore: number): OwedPartWithMoneyIn[] {
    return this.#moneyIn.all({ days: `-${daysBefore} days` });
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
