// What the accounts report returns (db/reports/account-report.ts).
import type { AccountRow } from './account.ts';
import type { LinkKind, LinkProvider } from './link.ts';
import type { HoldingRow } from './holding.ts';

/** An account with its connection, as the Accounts list shows it. */
export type AccountWithLink = AccountRow & {
  institution_name: string | null;
  kind: LinkKind;
  manual: number;
  provider: LinkProvider;
  /** SimpleFIN only: what is wrong with this one account, and the day it stopped coming. */
  sync_error: string | null;
  missing_since: string | null;
};

/** A manual account with its mortgage and home details, as the app shows it. */
export type ManualAccountRow = AccountRow & {
  escrow_monthly: number | null;
  payment_match: string | null;
  balance_as_of: string | null;
  address: string | null;
  property_type: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  square_footage: number | null;
  auto_update: number | null;
  mortgage_account_id: string | null;
  estimated_at: string | null;
  value_error: string | null;
};

/** A holding with its account's name. */
export type HoldingWithAccountName = HoldingRow & { account_name: string };
