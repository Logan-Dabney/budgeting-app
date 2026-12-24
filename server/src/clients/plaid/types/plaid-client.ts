// The shapes the Plaid client and its interfaces use. Types only.
import type { PlaidApi } from 'plaid/legacy';

/** What Plaid Link asks for: the products a connection needs and may have. */
export type LinkTokenOptions = {
  products: string[];
  optional_products?: string[];
  /** How far back to fetch transactions on the first sync. */
  days_requested?: number;
  redirect_uri?: string;
};

/** What Plaid Link needs to sign in again to a bank that is already linked. */
export type RepairTokenOptions = { access_token: string; redirect_uri?: string };

/** The SDK methods the client uses (tests pass a stand-in shaped like Plaid's SDK). */
export type PlaidSdk = Pick<
  PlaidApi,
  | 'linkTokenCreate'
  | 'itemPublicTokenExchange'
  | 'itemRemove'
  | 'itemGet'
  | 'transactionsSync'
  | 'accountsGet'
  | 'liabilitiesGet'
  | 'investmentsHoldingsGet'
  | 'investmentsTransactionsGet'
  | 'sandboxPublicTokenCreate'
>;

/** A raw Plaid (axios) error that reached Plaid: it has Plaid's response, with Plaid's error body. */
export type RawPlaidError = { response: { data?: { error_code?: string; error_message?: string } } };
