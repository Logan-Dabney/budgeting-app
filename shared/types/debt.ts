// Debt, as the server sends it. Shared by the server and the web app. Types only, no values: import them with
// `import type`, so neither app needs this folder when it runs.

// Why month end never aims leftover at a debt: its rate is under debtMinRate, or it's a mortgage whose saved
// payoff plan already gets its own extra payment.
export type MonthEndDebtSkip = 'below_min_rate' | 'own_payoff_plan';

// GET /api/month-end-debt: the debt month end aims leftover at, from the saved plan (getMonthEndDebt in
// server/src/domains/budget/allocation-service.ts), and the debts it leaves out, so the Debt screen can say why
// month end may differ from its payoff order.
export type MonthEndDebt = {
  /** null when no debt qualifies. */
  debt: { account_id: string; name: string } | null;
  left_out: { account_id: string; name: string; reason: MonthEndDebtSkip }[];
};
