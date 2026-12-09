// Rows of the accounts table: linked accounts and the ones you enter yourself.
import type { ACCOUNT_TYPES } from '../../config/constants.ts';

/** The account types the app knows (Plaid's, which manual accounts use too). */
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** An accounts row, as SELECT * returns it. type holds whatever Plaid sent. */
export type AccountRow = {
  account_id: string;
  item_id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  type: string | null;
  subtype: string | null;
  balance_current: number | null;
  balance_available: number | null;
  balance_limit: number | null;
  iso_currency_code: string | null;
  updated_at: string;
  /** APR in percent, for cards and loans. */
  interest_rate: number | null;
  min_payment: number | null;
  note: string | null;
  next_payment_due: string | null;
  /** 'plaid' when the rate and payment come from the lender. */
  terms_source: 'plaid' | null;
  /** JSON: how this account's CSV files lay out their columns, saved by the last CSV import. */
  import_column_map: string | null;
};

/** What Plaid sends for an account, as domains/accounts/sync-service.ts saves it. */
export type SyncedAccount = Pick<
  AccountRow,
  | 'account_id'
  | 'name'
  | 'official_name'
  | 'mask'
  | 'type'
  | 'subtype'
  | 'balance_current'
  | 'balance_available'
  | 'balance_limit'
  | 'iso_currency_code'
>;

/** A lender's rate, minimum payment and next due date from Plaid Liabilities. null leaves what's there. */
export type LenderTerms = {
  interest_rate: number | null;
  min_payment: number | null;
  next_payment_due: string | null;
};

/** What a manual account save writes. */
export type ManualAccountFields = Pick<
  AccountRow,
  'name' | 'type' | 'subtype' | 'balance_current' | 'balance_available' | 'interest_rate' | 'min_payment' | 'note'
>;
