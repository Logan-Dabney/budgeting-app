// Rows of the transactions table, and of the transaction_lines view built on it (schema.ts).

export type CategorySource = 'plaid' | 'rule' | 'user';
export type FundSource = 'rule' | 'user';

/** A transactions row, as SELECT * returns it. amount: positive = money leaving the account. */
export type TransactionRow = {
  transaction_id: string;
  account_id: string;
  date: string;
  authorized_date: string | null;
  name: string;
  merchant_name: string | null;
  amount: number;
  iso_currency_code: string | null;
  pending: number;
  plaid_category_primary: string | null;
  plaid_category_detailed: string | null;
  plaid_category_confidence: string | null;
  category_id: number | null;
  category_source: CategorySource | null;
  updated_at: string;
  fund_id: number | null;
  fund_source: FundSource | null;
  /** Your note, null when none. A sync never writes it. */
  note: string | null;
  /** The name you chose over the bank's, null to show the bank's. A sync never writes it. */
  display_name: string | null;
  /** 1: left out of everything that counts money (budgets, trends, alerts, taxes, Ask...). */
  hidden: number;
};

/**
 * A transaction_lines row (the view in schema.ts): a transaction, or one part
 * of a split one with the part's amount, category and fund.
 */
export type TransactionLineRow = Omit<TransactionRow, 'category_source' | 'fund_source' | 'hidden'> & {
  category_source: CategorySource | 'split' | null;
  /** null unless it's a part of a split transaction. */
  split_id: number | null;
  split_note: string | null;
  split_tax_tag: string | null;
  /** The whole transaction's amount. */
  total_amount: number;
};

/** What a Plaid sync saves for one transaction: Plaid's own columns only. */
export type SyncedTransaction = {
  transaction_id: string;
  account_id: string;
  date: string;
  authorized_date: string | null;
  name: string;
  merchant_name: string | null;
  amount: number;
  iso_currency_code: string | null;
  pending: 0 | 1;
  plaid_category_primary: string | null;
  plaid_category_detailed: string | null;
  plaid_category_confidence: string | null;
};

/** What the category sorter reads for each transaction it may re-sort. */
export type CategorizeCandidate = Pick<
  TransactionRow,
  | 'transaction_id'
  | 'date'
  | 'amount'
  | 'name'
  | 'merchant_name'
  | 'plaid_category_primary'
  | 'plaid_category_detailed'
  | 'category_id'
  | 'category_source'
>;

/** A transaction whose category you picked by hand. */
export type HandPicked = Pick<TransactionRow, 'transaction_id' | 'date' | 'amount' | 'name' | 'merchant_name'>;

/** What the fund sorter reads for each transaction it may re-sort. */
export type FundCandidate = Pick<
  TransactionRow,
  'transaction_id' | 'date' | 'amount' | 'name' | 'merchant_name' | 'fund_id' | 'fund_source'
>;

/** Your own details on a transaction. */
export type TransactionDetails = Pick<TransactionRow, 'note' | 'display_name' | 'hidden'>;

/** Which fund paid for a transaction, and who chose it. */
export type TransactionFund = Pick<TransactionRow, 'fund_id' | 'fund_source'>;

/** A whole transaction on the bill calendar. */
export type TransactionDay = Pick<TransactionRow, 'transaction_id' | 'date' | 'amount' | 'pending'>;
