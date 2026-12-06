// Spotting mortgage payments (domains/accounts/mortgage.ts findMortgagePayments): money
// leaving your own accounts. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import { rows } from '../../rows.ts';

export interface PaymentCandidate {
  transaction_id: string;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  plaid_category_detailed: string | null;
  account_name: string;
}

export interface MortgageReads {
  /** Posted money out of accounts other than loans after that day, oldest first. */
  paymentCandidates(after: string): PaymentCandidate[];
}

export function mortgageReads(db: DatabaseSync) {
  const paymentCandidates = db.prepare(
    `
    SELECT t.transaction_id, t.date, t.name, t.merchant_name, t.amount, t.plaid_category_detailed, a.name AS account_name
    FROM transactions t JOIN accounts a USING (account_id)
    WHERE t.amount > 0 AND t.pending = 0 AND t.date > ?
      AND COALESCE(a.type, '') NOT IN ('loan')
    ORDER BY t.date, t.transaction_id`,
  );

  return {
    paymentCandidates: (after) => rows<PaymentCandidate>(paymentCandidates.all(after)),
  } satisfies MortgageReads;
}
