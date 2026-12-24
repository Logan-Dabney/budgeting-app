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
import { approxMonthsUntil } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import type { MortgageRow, PaymentCandidate } from '../../db/types/mortgage-report.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { LiabilitiesObject } from 'plaid/legacy';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { IMortgageDetailsStore } from '../../db/interfaces/mortgage-details-store.ts';
import type { IReadonlyMortgageReport } from '../../db/interfaces/mortgage-report.ts';
import type { IMortgageService } from './interfaces/mortgage-service.ts';
import type { MortgageOptions, AppliedLiabilities, MortgageSummary, RolledForward } from './types/mortgage.ts';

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

export const isMortgage = (a: Pick<AccountRow, 'type' | 'subtype'>): boolean =>
  a.type === 'loan' && a.subtype === 'mortgage';

/**
 * Monthly principal and interest for a loan with `months` payments left.
 * Mortgage payments usually include escrow (taxes and insurance), which
 * doesn't pay the loan down, so the payoff plan uses this instead.
 */
export function principalAndInterest(
  balance: number | null,
  rate: number | null,
  months: number | null,
): number | null {
  if (balance === null || !(balance > 0) || months === null || !(months > 0)) return null;
  const r = (rate ?? 0) / 1200;
  if (r === 0) return round2(balance / months);
  return round2((balance * r) / (1 - (1 + r) ** -months));
}

// ---- Spotting mortgage payments in your transactions -------------------------

const matches = (payment: PaymentCandidate, text: string | null) => {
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
export function assignPayments(
  mortgages: Pick<MortgageRow, 'account_id' | 'payment_match'>[],
  payments: PaymentCandidate[],
): Map<string, PaymentCandidate[]> {
  const out = new Map<string, PaymentCandidate[]>(mortgages.map((m) => [m.account_id, []]));
  const open = mortgages.filter((m) => !String(m.payment_match ?? '').trim());
  for (const p of payments) {
    const hit = mortgages.find((m) => matches(p, m.payment_match));
    const target = hit ?? (open.length === 1 ? open[0] : null);
    // Every mortgage has its list, from the line above the loop.
    if (target) out.get(target.account_id)?.push(p);
  }
  return out;
}

// ---- Added by you: keep the balance moving with each payment -----------------

/**
 * Walk a balance forward through payments: each month's interest is added,
 * then the payment (less escrow) comes off. Without a rate the principal
 * can't be split out, so the balance stays put.
 */
export function rollForward<P extends { amount: number }>(
  balance: number | null,
  rate: number | null,
  escrow: number | null,
  payments: P[],
): RolledForward<P> {
  // No starting balance counts as 0.
  let bal = balance ?? 0;
  const applied: RolledForward<P>['applied'] = [];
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

export class MortgageService implements IMortgageService {
  #accountStore: IAccountStore;
  #mortgageDetailsStore: IMortgageDetailsStore;
  #mortgageReport: IReadonlyMortgageReport;

  constructor({
    accountStore,
    mortgageDetailsStore,
    mortgageReport,
  }: {
    accountStore: IAccountStore;
    mortgageDetailsStore: IMortgageDetailsStore;
    mortgageReport: IReadonlyMortgageReport;
  }) {
    this.#accountStore = accountStore;
    this.#mortgageDetailsStore = mortgageDetailsStore;
    this.#mortgageReport = mortgageReport;
  }

  // ---- Linked: store what Plaid Liabilities returned ---------------------------

  /**
   * Save /liabilities/get results. The lender's numbers replace anything typed
   * in for the same field, since they're the real ones and change over time
   * (escrow adjustments, variable rates). Fields Plaid leaves empty are kept.
   */
  applyLiabilities(liabilities: Partial<LiabilitiesObject> = {}): AppliedLiabilities {
    const accounts = this.#accountStore;
    const mortgageDetails = this.#mortgageDetailsStore;
    for (const c of liabilities.credit ?? []) {
      // Plaid may leave the account out; no account of ours matches it.
      if (c.account_id === null) continue;
      const apr = (c.aprs ?? []).find((a) => a.apr_type === 'purchase_apr') ?? c.aprs?.[0];
      accounts.setLenderTerms(c.account_id, {
        interest_rate: apr?.apr_percentage ?? null,
        min_payment: c.minimum_payment_amount ?? null,
        next_payment_due: c.next_payment_due_date ?? null,
      });
    }
    for (const s of liabilities.student ?? []) {
      if (s.account_id === null) continue;
      accounts.setLenderTerms(s.account_id, {
        interest_rate: s.interest_rate_percentage ?? null,
        min_payment: s.minimum_payment_amount ?? null,
        next_payment_due: s.next_payment_due_date ?? null,
      });
    }
    for (const m of liabilities.mortgage ?? []) {
      if (!accounts.hasAccount(m.account_id)) continue;
      accounts.setLenderTerms(m.account_id, {
        interest_rate: m.interest_rate?.percentage ?? null,
        min_payment: m.next_monthly_payment ?? null,
        next_payment_due: m.next_payment_due_date ?? null,
      });
      // Some lenders report a mortgage as a generic loan; make sure it shows as one.
      accounts.markAccountAsMortgage(m.account_id);
      mortgageDetails.upsertLenderMortgageDetails({
        account_id: m.account_id,
        rate_type: m.interest_rate?.type ?? null,
        loan_type: m.loan_type_description ?? null,
        escrow_balance: m.escrow_balance ?? null,
        maturity_date: m.maturity_date ?? null,
        origination_date: m.origination_date ?? null,
        origination_principal: m.origination_principal_amount ?? null,
        ytd_interest_paid: m.ytd_interest_paid ?? null,
        ytd_principal_paid: m.ytd_principal_paid ?? null,
        last_payment_amount: m.last_payment_amount ?? null,
        last_payment_date: m.last_payment_date ?? null,
        past_due_amount: m.past_due_amount ?? null,
        has_pmi: m.has_pmi == null ? null : m.has_pmi ? 1 : 0,
      });
    }
    return {
      credit: liabilities.credit?.length ?? 0,
      student: liabilities.student?.length ?? 0,
      mortgage: liabilities.mortgage?.length ?? 0,
    };
  }

  // ---- Spotting mortgage payments in your transactions -------------------------

  /** Mortgage payments leaving your own accounts (not the loan account itself), oldest first. */
  getMortgagePayments({ since = '0000-00-00', viewerId = null }: { since?: string; viewerId?: number | null } = {}) {
    return this.#mortgageReport
      .getPaymentCandidatesAfterOldestFirst(since, viewerId)
      .filter(
        (t) =>
          t.plaid_category_detailed === 'LOAN_PAYMENTS_MORTGAGE_PAYMENT' ||
          MORTGAGE_WORDS.test(`${t.merchant_name ?? ''} ${t.name}`),
      );
  }

  // ---- Added by you: keep the balance moving with each payment -----------------

  /** Remember the balance you entered and the day, as the starting point for estimates. */
  setManualMortgageAnchor(
    accountId: string,
    balance: number | null,
    date: string,
    { escrowMonthly, paymentMatch }: MortgageOptions = {},
  ) {
    this.#mortgageDetailsStore.upsertMortgageAnchor(accountId, balance, date);
    this.setManualMortgageOptions(accountId, { escrowMonthly, paymentMatch });
  }

  setManualMortgageOptions(accountId: string, { escrowMonthly, paymentMatch }: MortgageOptions = {}) {
    const mortgageDetails = this.#mortgageDetailsStore;
    mortgageDetails.insertManualMortgageDetailsIfMissing(accountId);
    if (escrowMonthly !== undefined) {
      mortgageDetails.setMortgageEscrow(accountId, escrowMonthly);
    }
    if (paymentMatch !== undefined) {
      const text = paymentMatch ? String(paymentMatch).trim().slice(0, 60) || null : null;
      mortgageDetails.setMortgagePaymentMatch(accountId, text);
    }
  }

  /**
   * Re-estimate every mortgage you added yourself from its starting balance and
   * the payments since. Deterministic, so running it after every sync never
   * counts a payment twice. The shared ones go by what everyone sees, so a private
   * account never moves them.
   */
  updateManualMortgages(): { account_id: string; balance: number }[] {
    return [null, ...this.#mortgageReport.getOwnersOfPrivateMortgages()].flatMap((viewerId) =>
      this.#updateManualMortgagesSeenBy(viewerId),
    );
  }

  /** null: the shared ones. A person's id: only their private ones, by all that they see. */
  #updateManualMortgagesSeenBy(viewerId: number | null): { account_id: string; balance: number }[] {
    const all = this.#mortgageReport.getMortgagesWithDetailsByName(viewerId).filter((m) => m.item_kind === 'manual');
    const mortgages = all.filter(
      (m): m is MortgageRow & { anchor_date: string } =>
        Boolean(m.anchor_date) && (viewerId === null || m.private_from !== null),
    );
    if (mortgages.length === 0) return [];
    const earliest = mortgages.reduce((d, m) => (m.anchor_date < d ? m.anchor_date : d), '9999-12-31');
    const byAccount = assignPayments(all, this.getMortgagePayments({ since: earliest, viewerId }));
    const accounts = this.#accountStore;
    const changed = [];
    for (const m of mortgages) {
      const payments = (byAccount.get(m.account_id) ?? []).filter((p) => p.date > m.anchor_date);
      const { balance } = rollForward(m.anchor_balance, m.interest_rate, m.escrow_monthly, payments);
      if (Math.abs(balance - (m.balance_current ?? 0)) > 0.004) {
        accounts.setAccountBalance(m.account_id, balance);
        changed.push({ account_id: m.account_id, balance });
      }
    }
    return changed;
  }

  // ---- What the app shows ------------------------------------------------------

  getMortgageSummary(today: string): MortgageSummary {
    const rows = this.#mortgageReport.getMortgagesWithDetailsByName(null);
    const payments = this.getMortgagePayments();
    const byAccount = assignPayments(rows, payments);
    const mortgages = rows.map((m) => {
      const manual = m.item_kind === 'manual';
      const mine = byAccount.get(m.account_id) ?? [];
      const remaining = approxMonthsUntil(today, m.maturity_date);
      const pi = principalAndInterest(m.balance_current, m.interest_rate, remaining);
      const anchorDate = m.anchor_date;
      const originationPrincipal = m.origination_principal ?? 0;
      let estimate: RolledForward<PaymentCandidate> | null = null;
      if (manual && anchorDate) {
        estimate = rollForward(
          m.anchor_balance,
          m.interest_rate,
          m.escrow_monthly,
          mine.filter((p) => p.date > anchorDate),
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
          (manual && m.min_payment != null && m.escrow_monthly != null
            ? round2(m.min_payment - m.escrow_monthly)
            : null),
        escrow_monthly: m.escrow_monthly,
        escrow_balance: m.escrow_balance,
        next_payment_due: m.next_payment_due,
        maturity_date: m.maturity_date,
        months_left: remaining,
        origination_date: m.origination_date,
        origination_principal: m.origination_principal,
        paid_off_percent:
          originationPrincipal > 0
            ? Math.round(Math.max(0, Math.min(1, 1 - (m.balance_current ?? 0) / originationPrincipal)) * 100)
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
}
