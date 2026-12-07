// The debt planner (domains/planning/debt.ts listDebts): cards and loans with a balance, with
// their connection and mortgage details. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { LinkKind } from '../../types/link.ts';
import { rows } from '../../rows.ts';

export interface DebtRow {
  account_id: string;
  name: string;
  type: string;
  subtype: string | null;
  balance_current: number;
  /** APR in percent. */
  interest_rate: number | null;
  min_payment: number | null;
  next_payment_due: string | null;
  terms_source: string | null;
  item_id: string;
  institution_name: string | null;
  item_kind: LinkKind;
  /** Mortgages only. */
  maturity_date: string | null;
  escrow_monthly: number | null;
}

export interface DebtReads {
  /** Every card and loan with a balance above zero, by name. */
  debts(): DebtRow[];
}

export function debtReads(db: DatabaseSync) {
  const debts = db.prepare(
    `
    SELECT a.account_id, a.name, a.type, a.subtype, a.balance_current, a.interest_rate, a.min_payment,
      a.next_payment_due, a.terms_source, a.item_id, i.institution_name, i.kind AS item_kind,
      m.maturity_date, m.escrow_monthly
    FROM accounts a JOIN items i USING (item_id) LEFT JOIN mortgage_details m USING (account_id)
    WHERE a.type IN ('credit', 'loan') AND COALESCE(a.balance_current, 0) > 0
    ORDER BY a.name`,
  );

  return {
    debts: () => rows<DebtRow>(debts.all()),
  } satisfies DebtReads;
}
