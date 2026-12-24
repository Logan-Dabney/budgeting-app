// How much of a charge someone owes you for counts as your spending, and how much of the money that
// pays it back counts as money in. The transaction_lines view and the reports that read the tables
// themselves use these same pieces, so they can't disagree. They expect `s` to be transaction_splits
// and `t` to be transactions.

/** What was paid back on the part, 0 when nothing was. */
export const PAID_BACK = '(SELECT COALESCE(SUM(p.amount), 0) FROM paybacks p WHERE p.split_id = s.id)';

/** How much of the transaction pays parts back, 0 when none of it does. */
export const PAYS_BACK =
  '(SELECT COALESCE(SUM(p.amount), 0) FROM paybacks p WHERE p.transaction_id = t.transaction_id)';

/** Whether the transaction pays anything back. */
export const IS_PAYBACK = 'EXISTS (SELECT 1 FROM paybacks p WHERE p.transaction_id = t.transaction_id)';

/** A part's spending: nothing while you expect it back, what never came once you stop expecting it. */
export const COUNTED_PART = `(CASE WHEN s.owed_by IS NULL THEN s.amount
    WHEN s.owed_closed_on IS NULL THEN 0
    ELSE ROUND(s.amount - ${PAID_BACK}, 2) END)`;

/** An unsplit transaction's amount: money that pays you back counts only for what is beyond that. */
export const COUNTED_WHOLE = `(CASE WHEN ${IS_PAYBACK} THEN MIN(0, ROUND(t.amount + ${PAYS_BACK}, 2)) ELSE t.amount END)`;

/**
 * What a transaction costs the household, split or not: all of it but what others owe or paid back. Of a split
 * one only the spending, so not the cash back you took at the till (a part in Transfers).
 */
export const HOUSEHOLD_PART = `ROUND(COALESCE((SELECT SUM(CASE WHEN sc.kind != 'expense' THEN 0 ELSE ${COUNTED_PART} END)
    FROM transaction_splits s LEFT JOIN categories sc ON sc.id = s.category_id
    WHERE s.transaction_id = t.transaction_id), ${COUNTED_WHOLE}), 2)`;
