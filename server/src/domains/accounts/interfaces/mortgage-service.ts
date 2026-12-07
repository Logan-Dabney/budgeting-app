// Mortgages: what Plaid Liabilities reports, keeping one you added up to date from the payments
// spotted in your accounts, and the Mortgages screen. MortgageService (../mortgage-service.ts)
// fills these.
import type { LiabilitiesObject } from 'plaid/legacy';
import type { PaymentCandidate } from '../../../db/types/mortgage-report.ts';

/** Escrow and "payment shows up as" text for a mortgage you added; undefined leaves one alone. */
export type MortgageOptions = { escrowMonthly?: number | null; paymentMatch?: string | null };

/** How many of each kind of liability Plaid sent. */
export type AppliedLiabilities = { credit: number; student: number; mortgage: number };

/** One mortgage as the Mortgages screen shows it. */
export type MortgageView = {
  account_id: string;
  name: string;
  institution: string | null;
  source: string;
  balance: number;
  interest_rate: number | null;
  monthly_payment: number | null;
  principal_and_interest: number | null;
  escrow_monthly: number | null;
  [field: string]: unknown;
};

/** The Mortgages screen, and mortgage payments with no mortgage to put them against. */
export type MortgageSummary = {
  mortgages: MortgageView[];
  unassigned_payments: { date: string; amount: number; name: string }[];
};

export interface IReadonlyMortgageService {
  /** Mortgage payments leaving your own accounts (not the loan account itself), oldest first. */
  getMortgagePayments(options?: { since?: string }): PaymentCandidate[];
  getMortgageSummary(today: string): MortgageSummary;
}

export interface IMortgageService extends IReadonlyMortgageService {
  /** Saves /liabilities/get results: the lender's numbers replace typed-in ones. */
  applyLiabilities(liabilities?: Partial<LiabilitiesObject>): AppliedLiabilities;
  /** The balance you entered and the day, as the starting point for estimates. */
  setManualMortgageAnchor(accountId: string, balance: number, date: string, options?: MortgageOptions): void;
  setManualMortgageOptions(accountId: string, options?: MortgageOptions): void;
  /** Re-estimates every mortgage you added from its starting balance and the payments since. */
  updateManualMortgages(): { account_id: string; balance: number }[];
}
