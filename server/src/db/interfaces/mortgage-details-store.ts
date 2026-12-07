// The mortgage_details table: what a lender tells us about a mortgage (Plaid
// Liabilities), or the starting balance and options for one you added.
// Callers: domains/accounts/mortgage-service.ts, domains/accounts/manual-account-service.ts and the sample data.
import type { MortgageDetailsRow, LenderMortgageDetails } from '../types/mortgage-details.ts';

export interface IReadonlyMortgageDetailsStore {
  getMortgageDetails(accountId: string): MortgageDetailsRow | undefined;
}

export interface IMortgageDetailsStore extends IReadonlyMortgageDetailsStore {
  /** The lender's facts, marked as from Plaid. Escrow and payment text you typed stay. */
  upsertLenderMortgageDetails(details: LenderMortgageDetails): void;
  /** The balance you entered and the day, as a manual mortgage's starting point. */
  upsertMortgageAnchor(accountId: string, balance: number | null, date: string): void;
  /** A manual details row, if the account has none. */
  insertManualMortgageDetailsIfMissing(accountId: string): void;
  setMortgageEscrow(accountId: string, escrowMonthly: number | null): void;
  /** How the payment reads on your bank statement. */
  setMortgagePaymentMatch(accountId: string, text: string | null): void;
  deleteMortgageDetails(accountId: string): void;
}
