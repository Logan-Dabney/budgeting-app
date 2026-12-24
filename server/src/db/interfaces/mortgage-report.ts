// Mortgages with their connection and details (domains/accounts/mortgage-service.ts),
// payoff plans on mortgages still owed (month end, domains/budget/allocation-service.ts),
// and spotting mortgage payments: money leaving your own accounts.
import type { MortgageRow, ActiveMortgagePlan, PaymentCandidate } from '../types/mortgage-report.ts';

export interface IReadonlyMortgageReport {
  /** The mortgages this person sees (null: that everyone does) with their connection and details, by name. */
  getMortgagesWithDetailsByName(viewerId: number | null): MortgageRow[];
  /** Who has a mortgage only they see. */
  getOwnersOfPrivateMortgages(): number[];
  /** Plans on mortgages with a balance left. */
  getActiveMortgagePlans(): ActiveMortgagePlan[];
  /** Posted money out of accounts other than loans after that day that this person sees (null: that everyone does), oldest first. */
  getPaymentCandidatesAfterOldestFirst(after: string, viewerId: number | null): PaymentCandidate[];
}
