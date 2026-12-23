// What the forecast report returns (db/reports/forecast-report.ts).

/** One spending line's amount, and the account it was paid from. */
export type ExpenseLineAmount = { transaction_id: string; account_id: string; amount: number };
