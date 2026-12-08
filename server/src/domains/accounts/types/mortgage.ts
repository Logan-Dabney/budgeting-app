// The shapes MortgageService takes and returns (../interfaces/mortgage-service.ts).

/** Escrow and "payment shows up as" text for a mortgage you added; undefined leaves one alone. */
export type MortgageOptions = { escrowMonthly?: number | null; paymentMatch?: string | null };

/**
 * A balance walked forward through payments (rollForward in ../mortgage-service.ts): each payment
 * with the interest and principal it paid; principal is null when there is no rate to split it.
 */
export type RolledForward<P> = {
  balance: number;
  applied: (P & { interest?: number; principal: number | null })[];
};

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
