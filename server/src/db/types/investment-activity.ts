// Rows of the investment_transactions table: buys, sells, dividends and
// deposits at a brokerage.

/** One buy, sell, dividend or deposit from a brokerage sync. amount: positive = cash leaving. */
export type SyncedActivity = {
  investment_transaction_id: string;
  account_id: string;
  security_id: string | null;
  ticker: string | null;
  date: string;
  name: string;
  type: string | null;
  subtype: string | null;
  quantity: number | null;
  price: number | null;
  amount: number;
  fees: number | null;
  iso_currency_code: string | null;
};

/** An investment_transactions row. */
export type InvestmentActivityRow = SyncedActivity & { updated_at: string };

/** Which cash movements a total adds up: dividends and interest, deposits and contributions, or withdrawals and distributions. */
export type InvestmentCashKind = 'dividends' | 'deposits' | 'withdrawals';
