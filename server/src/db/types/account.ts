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
  /** The bank, when its connection covers several (SimpleFIN); null = the connection's own. */
  institution_name: string | null;
  /** When it came into the app (UTC); null = not known (entered by hand before
   * this was kept). A bank's from before then has its connection's day, which can be too early. */
  added_at: string | null;
  /** Whose it is: a label, it counts the same either way. null = everyone's. */
  person_id: number | null;
  /** Who linked its bank or entered it; null for the sample data. */
  added_by: number | null;
  /** The first day only added_by sees it (PRIVATE_FROM_START: always); null = everyone does. */
  private_from: string | null;
};

/** What a sync saves for an account (domains/accounts/sync-service.ts, simplefin-sync-service.ts). */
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
> & {
  /** Left out for a connection to one bank. */
  institution_name?: string | null;
};

/** What changing a SimpleFIN account's type writes. */
export type AccountTypeChange = Pick<AccountRow, 'type' | 'subtype' | 'balance_current' | 'balance_available'>;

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

/** A new manual account: also who adds it, whose it is and whether only they see it. */
export type NewManualAccount = ManualAccountFields & Pick<AccountRow, 'added_by' | 'person_id' | 'private_from'>;

/** Whose account became private, and when. Never which one. */
export type AccountMadePrivate = { person: string; date: string };
