// Mortgages with their connection and details (domains/accounts/mortgage-service.ts),
// payoff plans on mortgages still owed (month end, domains/budget/allocation-service.ts),
// and spotting mortgage payments: money leaving your own accounts.
import type { MortgageRow, ActiveMortgagePlan, PaymentCandidate } from '../types/mortgage-report.ts';

export interface IReadonlyMortgageReport {
  /** Every mortgage with its connection and details, by name. */
  getMortgagesWithDetailsByName(): MortgageRow[];
  /** Plans on mortgages with a balance left. */
  getActiveMortgagePlans(): ActiveMortgagePlan[];
  /** Posted money out of accounts other than loans after that day, oldest first. */
  getPaymentCandidatesAfterOldestFirst(after: string): PaymentCandidate[];
}
