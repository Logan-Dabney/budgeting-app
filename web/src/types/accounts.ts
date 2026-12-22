// What the account routes send: the Accounts tab and Settings > Accounts both show them.

// GET /api/items: a linked bank or brokerage.
export type Item = {
  item_id: string;
  institution_name: string | null;
  kind: string;
  last_synced_at: string | null;
  last_error: string | null;
  /** One of Plaid's made-up test banks, linked with Sandbox keys. */
  sandbox?: boolean;
};

// GET /api/accounts: an account at a linked bank, or one added by hand.
export type LinkedAccount = {
  account_id: string;
  item_id: string;
  name: string;
  mask: string | null;
  type: string | null;
  subtype: string | null;
  balance_current: number | null;
  interest_rate: number | null;
  min_payment: number | null;
  next_payment_due: string | null;
  terms_source: string | null;
};

// A manual account, or the parts of a linked one the sheets show.
export type Account = {
  account_id?: string;
  name?: string;
  type?: string;
  subtype?: string | null;
  manual_kind?: string;
  balance_current?: number | null;
  interest_rate?: number | null;
  min_payment?: number | null;
  note?: string | null;
  escrow_monthly?: number | null;
  payment_match?: string | null;
  address?: string | null;
  property_type?: string | null;
  auto_update?: boolean | number;
  mortgage_account_id?: string | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  square_footage?: number | null;
  value_error?: string | null;
};

// GET /api/manual-accounts: the accounts added by hand, the kinds you can add, and what a home can be.
export type ManualAccounts = {
  kinds: { id: string; label: string; debt: boolean }[];
  accounts: (Account & {
    account_id: string;
    type: string | null;
    balance_current: number | null;
    updated_at: string;
  })[];
  property_types: string[];
  home_value_auto: boolean;
};
