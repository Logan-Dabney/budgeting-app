// Mortgages: what Plaid Liabilities reports, keeping one you added up to date from the payments
// spotted in your accounts, and the Mortgages screen. MortgageService (../mortgage-service.ts)
// fills these.
import type { LiabilitiesObject } from 'plaid/legacy';
import type { PaymentCandidate } from '../../../db/types/mortgage-report.ts';
import type { MortgageOptions, AppliedLiabilities, MortgageSummary } from '../types/mortgage.ts';

export interface IReadonlyMortgageService {
  /** Mortgage payments leaving your own accounts (not the loan account itself), oldest first: those `viewerId` sees, or everyone does when left out. */
  getMortgagePayments(options?: { since?: string; viewerId?: number | null }): PaymentCandidate[];
  getMortgageSummary(today: string): MortgageSummary;
}

export interface IMortgageService extends IReadonlyMortgageService {
  /** Saves /liabilities/get results: the lender's numbers replace typed-in ones. */
  applyLiabilities(liabilities?: Partial<LiabilitiesObject>): AppliedLiabilities;
  /** The balance you entered and the day, as the starting point for estimates. */
  setManualMortgageAnchor(accountId: string, balance: number | null, date: string, options?: MortgageOptions): void;
  setManualMortgageOptions(accountId: string, options?: MortgageOptions): void;
  /** Re-estimates every mortgage you added from its starting balance and the payments since. */
  updateManualMortgages(): { account_id: string; balance: number }[];
}
