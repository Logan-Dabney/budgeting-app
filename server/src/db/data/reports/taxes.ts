// The tax summary (domains/taxes/taxes.ts): mortgages for the interest estimate, taxable
// investment income and sales, and the year's transaction lines with their
// tax tags. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { LinkKind } from '../../types/link.ts';
import type { InvestmentActivityRow } from '../../types/investment-activity.ts';
import { rows } from '../../rows.ts';

/** A mortgage with what the interest estimate needs. */
export interface TaxMortgageRow {
  account_id: string;
  name: string;
  interest_rate: number | null;
  balance_current: number | null;
  item_kind: LinkKind;
  /** null when it has no mortgage_details row. */
  source: string | null;
  ytd_interest_paid: number | null;
  escrow_monthly: number | null;
  payment_match: string | null;
  anchor_balance: number | null;
  anchor_date: string | null;
}

/** A transaction line in the year, with its account and tax tag. */
export interface TaxLineRow {
  transaction_id: string;
  split_id: number | null;
  split_note: string | null;
  total_amount: number;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  pending: number;
  plaid_category_primary: string | null;
  plaid_category_detailed: string | null;
  account_name: string;
  account_type: string | null;
  account_subtype: string | null;
  /** The part's own tag, else the transaction's (null = none set). */
  tax_tag: string | null;
}

export interface TaxesReads {
  /** Every mortgage, by name. */
  mortgages(): TaxMortgageRow[];
  /** All investment activity, oldest first, with the account's name. */
  investmentActivity(): (InvestmentActivityRow & { account_name: string })[];
  /** Transaction lines between two days (inclusive), newest first. */
  taggedLines(from: string, to: string): TaxLineRow[];
}

export function taxesReads(db: DatabaseSync) {
  const mortgages = db.prepare(
    `
    SELECT a.account_id, a.name, a.interest_rate, a.balance_current, i.kind AS item_kind, m.source, m.ytd_interest_paid,
      m.escrow_monthly, m.payment_match, m.anchor_balance, m.anchor_date
    FROM accounts a JOIN items i USING (item_id) LEFT JOIN mortgage_details m USING (account_id)
    WHERE a.type = 'loan' AND a.subtype = 'mortgage' ORDER BY a.name`,
  );
  const investmentActivity = db.prepare(
    `
    SELECT t.*, a.name AS account_name FROM investment_transactions t JOIN accounts a USING (account_id)
    ORDER BY t.date, t.investment_transaction_id`,
  );
  const taggedLines = db.prepare(
    `
    SELECT t.transaction_id, t.split_id, t.split_note, t.total_amount, t.date, t.name, t.merchant_name, t.amount, t.pending,
      t.plaid_category_primary, t.plaid_category_detailed, a.name AS account_name, a.type AS account_type,
      a.subtype AS account_subtype, COALESCE(t.split_tax_tag, x.tag) AS tax_tag
    FROM transaction_lines t JOIN accounts a USING (account_id) LEFT JOIN tax_tags x USING (transaction_id)
    WHERE t.date BETWEEN ? AND ? ORDER BY t.date DESC, t.transaction_id, t.split_id`,
  );

  return {
    mortgages: () => rows<TaxMortgageRow>(mortgages.all()),
    investmentActivity: () => rows<InvestmentActivityRow & { account_name: string }>(investmentActivity.all()),
    taggedLines: (from, to) => rows<TaxLineRow>(taggedLines.all(from, to)),
  } satisfies TaxesReads;
}
