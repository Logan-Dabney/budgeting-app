// Mortgages (and the rest of Plaid Liabilities) without typing numbers in.
//
// Two ways a mortgage stays up to date:
//  1. Linked: Plaid Liabilities gives the lender's own balance, rate, monthly
//     payment, next due date, escrow and payoff date on every sync.
//  2. Added by you (lenders Plaid can't reach): you enter the balance once.
//     After that, each mortgage payment we spot in your checking account
//     lowers the balance by its principal part (payment minus escrow minus
//     that month's interest). Enter the balance again any time to correct it.
//
// Plaid Liabilities also fills in APRs, minimums and due dates for linked
// credit cards and student loans, so those don't need typing in either.
import { daysBetween } from './dates.js';

const round2 = (n) => Math.round(n * 100) / 100;

// Plaid errors meaning "this bank has no liabilities data for this link".
// They're normal (most checking-only banks), so they never fail a sync.
export const NO_LIABILITIES_ERRORS = new Set([
  'PRODUCTS_NOT_SUPPORTED',
  'NO_LIABILITY_ACCOUNTS',
  'PRODUCT_NOT_READY',
  'ADDITIONAL_CONSENT_REQUIRED',
  'INVALID_PRODUCT',
  'PRODUCT_NOT_ENABLED',
  'NO_ACCOUNTS',
]);

// Who services a mortgage, as it shows up on a bank statement. Plaid usually
// tags these as LOAN_PAYMENTS_MORTGAGE_PAYMENT already; this catches the rest.
const MORTGAGE_WORDS =
  /\b(mortgage|mtg|mortg|home ?loan|mr\.? ?cooper|rocket ?mortgage|loancare|newrez|shellpoint|pennymac|freedom mtg|nationstar|dovenmuehle|cenlar|roundpoint|lakeview loan|carrington mtg)\b/i;

export const isMortgage = (a) => a.type === 'loan' && a.subtype === 'mortgage';

/**
 * Monthly principal and interest for a loan with `months` payments left.
 * Mortgage payments usually include escrow (taxes and insurance), which
 * doesn't pay the loan down, so the payoff plan uses this instead.
 */
export function principalAndInterest(balance, rate, months) {
  if (!(balance > 0) || !(months > 0)) return null;
  const r = (rate ?? 0) / 1200;
  if (r === 0) return round2(balance / months);
  return round2((balance * r) / (1 - (1 + r) ** -months));
}

export function monthsUntil(today, date) {
  if (!date) return null;
  return Math.max(1, Math.round(daysBetween(today, date) / 30.4375));
}

// ---- Linked: store what Plaid Liabilities returned ---------------------------

/**
 * Save /liabilities/get results. The lender's numbers replace anything typed
 * in for the same field, since they're the real ones and change over time
 * (escrow adjustments, variable rates). Fields Plaid leaves empty are kept.
 */
export function applyLiabilities(db, liabilities = {}) {
  const terms = db.prepare(`UPDATE accounts SET
      interest_rate = COALESCE(?, interest_rate), min_payment = COALESCE(?, min_payment),
      next_payment_due = COALESCE(?, next_payment_due), terms_source = 'plaid'
    WHERE account_id = ?`);
  for (const c of liabilities.credit ?? []) {
    const apr = (c.aprs ?? []).find((a) => a.apr_type === 'purchase_apr') ?? c.aprs?.[0];
    terms.run(
      apr?.apr_percentage ?? null,
      c.minimum_payment_amount ?? null,
      c.next_payment_due_date ?? null,
      c.account_id,
    );
  }
  for (const s of liabilities.student ?? []) {
    terms.run(
      s.interest_rate_percentage ?? null,
      s.minimum_payment_amount ?? null,
      s.next_payment_due_date ?? null,
      s.account_id,
    );
  }
  const details = db.prepare(`INSERT INTO mortgage_details (account_id, source, rate_type, loan_type,
      escrow_balance, maturity_date, origination_date, origination_principal, ytd_interest_paid,
      ytd_principal_paid, last_payment_amount, last_payment_date, past_due_amount, has_pmi, updated_at)
    VALUES (?, 'plaid', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(account_id) DO UPDATE SET source = 'plaid', rate_type = excluded.rate_type,
      loan_type = excluded.loan_type, escrow_balance = excluded.escrow_balance,
      maturity_date = excluded.maturity_date, origination_date = excluded.origination_date,
      origination_principal = excluded.origination_principal, ytd_interest_paid = excluded.ytd_interest_paid,
      ytd_principal_paid = excluded.ytd_principal_paid, last_payment_amount = excluded.last_payment_amount,
      last_payment_date = excluded.last_payment_date, past_due_amount = excluded.past_due_amount,
      has_pmi = excluded.has_pmi, updated_at = excluded.updated_at`);
  const exists = db.prepare('SELECT 1 FROM accounts WHERE account_id = ?');
  for (const m of liabilities.mortgage ?? []) {
    if (!exists.get(m.account_id)) continue;
    terms.run(
      m.interest_rate?.percentage ?? null,
      m.next_monthly_payment ?? null,
      m.next_payment_due_date ?? null,
      m.account_id,
    );
    // Some lenders report a mortgage as a generic loan; make sure it shows as one.
    db.prepare("UPDATE accounts SET type = 'loan', subtype = 'mortgage' WHERE account_id = ?").run(m.account_id);
    details.run(
      m.account_id,
      m.interest_rate?.type ?? null,
      m.loan_type_description ?? null,
      m.escrow_balance ?? null,
      m.maturity_date ?? null,
      m.origination_date ?? null,
      m.origination_principal_amount ?? null,
      m.ytd_interest_paid ?? null,
      m.ytd_principal_paid ?? null,
      m.last_payment_amount ?? null,
      m.last_payment_date ?? null,
      m.past_due_amount ?? null,
      m.has_pmi == null ? null : m.has_pmi ? 1 : 0,
    );
  }
  return {
    credit: liabilities.credit?.length ?? 0,
    student: liabilities.student?.length ?? 0,
    mortgage: liabilities.mortgage?.length ?? 0,
  };
}

// ---- Spotting mortgage payments in your transactions -------------------------

/** Mortgage payments leaving your own accounts (not the loan account itself), oldest first. */
export function findMortgagePayments(db, { since = '0000-00-00' } = {}) {
  return db
    .prepare(
      `
    SELECT t.transaction_id, t.date, t.name, t.merchant_name, t.amount, t.plaid_category_detailed, a.name AS account_name
    FROM transactions t JOIN accounts a USING (account_id)
    WHERE t.amount > 0 AND t.pending = 0 AND t.date > ?
      AND COALESCE(a.type, '') NOT IN ('loan')
    ORDER BY t.date, t.transaction_id`,
    )
    .all(since)
    .filter(
      (t) =>
        t.plaid_category_detailed === 'LOAN_PAYMENTS_MORTGAGE_PAYMENT' ||
        MORTGAGE_WORDS.test(`${t.merchant_name ?? ''} ${t.name}`),
    );
}

const matches = (payment, text) => {
  const needle = String(text ?? '')
    .trim()
    .toLowerCase();
  return needle && `${payment.merchant_name ?? ''} ${payment.name}`.toLowerCase().includes(needle);
};

/**
 * Which mortgage each payment belongs to. A mortgage with "payment shows up
 * as" text gets the payments containing it. With one mortgage, it gets every
 * other mortgage payment. With several, unmatched payments go to the one
 * mortgage without match text, if there's exactly one.
 */
export function assignPayments(mortgages, payments) {
  const out = new Map(mortgages.map((m) => [m.account_id, []]));
  const open = mortgages.filter((m) => !String(m.payment_match ?? '').trim());
  for (const p of payments) {
    const hit = mortgages.find((m) => matches(p, m.payment_match));
    const target = hit ?? (open.length === 1 ? open[0] : null);
    if (target) out.get(target.account_id).push(p);
  }
  return out;
}

function mortgageRows(db) {
  return db
    .prepare(
      `
    SELECT a.*, i.kind AS item_kind, i.institution_name, m.source, m.rate_type, m.loan_type, m.escrow_balance,
      m.escrow_monthly, m.payment_match, m.maturity_date, m.origination_date, m.origination_principal,
      m.ytd_interest_paid, m.ytd_principal_paid, m.last_payment_amount, m.last_payment_date,
      m.past_due_amount, m.has_pmi, m.anchor_balance, m.anchor_date, m.updated_at AS details_updated_at
    FROM accounts a JOIN items i USING (item_id) LEFT JOIN mortgage_details m USING (account_id)
    WHERE a.type = 'loan' AND a.subtype = 'mortgage'
    ORDER BY a.name`,
    )
    .all();
}

// ---- Added by you: keep the balance moving with each payment -----------------

/** Remember the balance you entered and the day, as the starting point for estimates. */
export function setManualMortgageAnchor(db, accountId, balance, date, { escrowMonthly, paymentMatch } = {}) {
  db.prepare(
    `INSERT INTO mortgage_details (account_id, source, anchor_balance, anchor_date, updated_at)
    VALUES (?, 'manual', ?, ?, datetime('now'))
    ON CONFLICT(account_id) DO UPDATE SET anchor_balance = excluded.anchor_balance,
      anchor_date = excluded.anchor_date, updated_at = excluded.updated_at`,
  ).run(accountId, balance, date);
  setManualMortgageOptions(db, accountId, { escrowMonthly, paymentMatch });
}

export function setManualMortgageOptions(db, accountId, { escrowMonthly, paymentMatch } = {}) {
  db.prepare("INSERT OR IGNORE INTO mortgage_details (account_id, source) VALUES (?, 'manual')").run(accountId);
  if (escrowMonthly !== undefined) {
    db.prepare('UPDATE mortgage_details SET escrow_monthly = ? WHERE account_id = ?').run(escrowMonthly, accountId);
  }
  if (paymentMatch !== undefined) {
    const text = paymentMatch ? String(paymentMatch).trim().slice(0, 60) || null : null;
    db.prepare('UPDATE mortgage_details SET payment_match = ? WHERE account_id = ?').run(text, accountId);
  }
}

/**
 * Walk a balance forward through payments: each month's interest is added,
 * then the payment (less escrow) comes off. Without a rate the principal
 * can't be split out, so the balance stays put.
 */
export function rollForward(balance, rate, escrow, payments) {
  let bal = balance;
  const applied = [];
  for (const p of payments) {
    if (rate == null) {
      applied.push({ ...p, principal: null });
      continue;
    }
    const interest = (bal * rate) / 1200;
    const principal = Math.max(0, Math.min(bal, p.amount - (escrow ?? 0) - interest));
    bal -= principal;
    applied.push({ ...p, interest: round2(interest), principal: round2(principal) });
  }
  return { balance: round2(bal), applied };
}

/**
 * Re-estimate every mortgage you added yourself from its starting balance and
 * the payments since. Deterministic, so running it after every sync never
 * counts a payment twice.
 */
export function updateManualMortgages(db) {
  const mortgages = mortgageRows(db).filter((m) => m.item_kind === 'manual' && m.anchor_date);
  if (mortgages.length === 0) return [];
  const all = mortgageRows(db).filter((m) => m.item_kind === 'manual');
  const earliest = mortgages.reduce((d, m) => (m.anchor_date < d ? m.anchor_date : d), '9999-12-31');
  const byAccount = assignPayments(all, findMortgagePayments(db, { since: earliest }));
  const update = db.prepare(
    "UPDATE accounts SET balance_current = ?, updated_at = datetime('now') WHERE account_id = ?",
  );
  const changed = [];
  for (const m of mortgages) {
    const payments = byAccount.get(m.account_id).filter((p) => p.date > m.anchor_date);
    const { balance } = rollForward(m.anchor_balance, m.interest_rate, m.escrow_monthly, payments);
    if (Math.abs(balance - (m.balance_current ?? 0)) > 0.004) {
      update.run(balance, m.account_id);
      changed.push({ account_id: m.account_id, balance });
    }
  }
  return changed;
}

// ---- What the app shows ------------------------------------------------------

export function mortgageSummary(db, today) {
  const rows = mortgageRows(db);
  const payments = findMortgagePayments(db);
  const byAccount = assignPayments(rows, payments);
  const mortgages = rows.map((m) => {
    const manual = m.item_kind === 'manual';
    const mine = byAccount.get(m.account_id) ?? [];
    const remaining = monthsUntil(today, m.maturity_date);
    const pi = principalAndInterest(m.balance_current, m.interest_rate, remaining);
    let estimate = null;
    if (manual && m.anchor_date) {
      estimate = rollForward(
        m.anchor_balance,
        m.interest_rate,
        m.escrow_monthly,
        mine.filter((p) => p.date > m.anchor_date),
      );
    }
    const last = mine.at(-1);
    return {
      account_id: m.account_id,
      name: m.name,
      institution: manual ? null : m.institution_name,
      source: manual ? 'manual' : m.source === 'plaid' ? 'plaid' : 'linked',
      balance: round2(m.balance_current ?? 0),
      interest_rate: m.interest_rate,
      rate_type: m.rate_type,
      loan_type: m.loan_type,
      monthly_payment: m.min_payment,
      principal_and_interest:
        pi ??
        (manual && m.min_payment != null && m.escrow_monthly != null ? round2(m.min_payment - m.escrow_monthly) : null),
      escrow_monthly: m.escrow_monthly,
      escrow_balance: m.escrow_balance,
      next_payment_due: m.next_payment_due,
      maturity_date: m.maturity_date,
      months_left: remaining,
      origination_date: m.origination_date,
      origination_principal: m.origination_principal,
      paid_off_percent:
        m.origination_principal > 0
          ? Math.round(Math.max(0, Math.min(1, 1 - (m.balance_current ?? 0) / m.origination_principal)) * 100)
          : null,
      ytd_interest_paid: m.ytd_interest_paid,
      ytd_principal_paid: m.ytd_principal_paid,
      past_due_amount: m.past_due_amount,
      has_pmi: m.has_pmi == null ? null : Boolean(m.has_pmi),
      last_payment: m.last_payment_date
        ? { amount: m.last_payment_amount, date: m.last_payment_date }
        : last
          ? { amount: last.amount, date: last.date }
          : null,
      payment_match: m.payment_match,
      balance_as_of: manual ? m.anchor_date : null,
      payments_since: estimate ? estimate.applied.length : null,
      recent_payments: mine
        .slice(-6)
        .reverse()
        .map((p) => ({
          transaction_id: p.transaction_id,
          date: p.date,
          amount: p.amount,
          name: p.merchant_name || p.name,
          account: p.account_name,
        })),
      updated_at: m.details_updated_at ?? m.updated_at,
      needs_rate: m.interest_rate == null,
    };
  });
  // Mortgage payments going out with no mortgage to put them against.
  const unassigned =
    rows.length === 0
      ? payments
          .slice(-3)
          .reverse()
          .map((p) => ({
            date: p.date,
            amount: p.amount,
            name: p.merchant_name || p.name,
          }))
      : [];
  return { mortgages, unassigned_payments: unassigned };
}
