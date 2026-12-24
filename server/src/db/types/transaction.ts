// Rows of the transactions table, its transaction_notes, and the transaction_lines view built
// on it (schema.ts).
import type { ImportFormat } from '../../../../shared/types/imports.ts';

export type CategorySource = 'plaid' | 'rule' | 'user';
export type FundSource = 'rule' | 'user';
/** The kind of file an imported transaction came from (OFX covers QFX too). */
export type ImportSource = ImportFormat;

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
  /** 1: left out of everything that counts money (budgets, trends, alerts, taxes, Ask...). */
  hidden: number;
  /** The file it was imported from; null for one a bank sync brought in. */
  import_source: ImportSource | null;
  /** The category it had when you said it was right: checked while the two are the same. */
  checked_category_id: number | null;
  /** 1: everyone saw it before its account was private, so they still do. */
  stays_shared: number;
};

/**
 * A transaction_lines row (the view in schema.ts): a transaction, or one part
 * of a split one with the part's amount, category and fund.
 */
export type TransactionLineRow = Omit<
  TransactionRow,
  'category_source' | 'fund_source' | 'hidden' | 'import_source' | 'checked_category_id' | 'stays_shared'
> & {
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

/** 0: only one person sees it. The rules sort it too, but it is in no count. */
type SeenByEveryone = { shared: 0 | 1 };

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
> &
  SeenByEveryone;

/** A transaction whose category you picked by hand. */
export type HandPicked = Pick<TransactionRow, 'transaction_id' | 'date' | 'amount' | 'name' | 'merchant_name'>;

/** What the fund sorter reads for each transaction it may re-sort. */
export type FundCandidate = Pick<
  TransactionRow,
  'transaction_id' | 'date' | 'amount' | 'name' | 'merchant_name' | 'fund_id' | 'fund_source'
> &
  SeenByEveryone;

/** A transaction_notes row: your note and your name for a transaction. No row = neither. */
export type TransactionNoteRow = {
  transaction_id: string;
  note: string | null;
  /** The name you chose over the bank's, null to show the bank's. */
  display_name: string | null;
  updated_at: string;
};

/** Your note and name; both null means no transaction_notes row. */
export type TransactionNote = Pick<TransactionNoteRow, 'note' | 'display_name'>;

/** Your own details on a transaction: its note and name, and hidden. */
export type TransactionDetails = TransactionNote & Pick<TransactionRow, 'hidden'>;

/** Which fund paid for a transaction, and who chose it. */
export type TransactionFund = Pick<TransactionRow, 'fund_id' | 'fund_source'>;

/** A whole transaction on the bill calendar. */
export type TransactionDay = Pick<TransactionRow, 'transaction_id' | 'date' | 'amount' | 'pending'>;

/** A transaction read back to check a file being imported against: is a row already there? */
export type ExistingTransaction = Pick<TransactionRow, 'transaction_id' | 'date' | 'amount' | 'name' | 'import_source'>;

/** What an import saves for one row of a bank file. Posted, with no Plaid category. */
export type ImportedTransaction = Pick<TransactionRow, 'transaction_id' | 'account_id' | 'date' | 'name' | 'amount'> & {
  import_source: ImportSource;
};

/** A transaction a bank sync brings in, to find an imported copy of it by. */
export type ImportedTwinQuery = Pick<TransactionRow, 'transaction_id' | 'account_id' | 'date' | 'amount' | 'name'>;
