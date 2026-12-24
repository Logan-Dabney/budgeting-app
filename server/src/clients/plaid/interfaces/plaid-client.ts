// What the server asks of Plaid: the narrow interfaces plaid-client.ts fills.
// Routes, jobs and domains name the client by these types, so they never
// import the client (or Plaid's SDK) to do so, and tests and demo mode can hand
// in a fake that fits. Interfaces only; the shapes they use are in ../types/.
import type { LinkTokenOptions, RepairTokenOptions } from '../types/plaid-client.ts';
import type {
  AccountBase,
  InvestmentsHoldingsGetResponse,
  InvestmentsTransactionsGetResponse,
  LiabilitiesGetResponse,
  TransactionsSyncResponse,
} from 'plaid/legacy';

// A call Plaid answers with an error rejects with a PlaidError (plaid-client.ts):
// Plaid's code and message, never the request. A call that never reached Plaid
// (network, timeout) rejects with the raw error, whose request config still holds
// the PLAID-SECRET header: log only its message, never the error object.

/** Linking a bank: the app opens Plaid Link, then the public token is traded for an access token. */
export interface IPlaidLink {
  createLinkToken(options: LinkTokenOptions): Promise<{ link_token: string; expiration: string }>;
  /**
   * A link token that signs in again to a bank already linked (Plaid's update mode). The connection
   * and its access token stay the same, so there is no public token to trade afterwards.
   */
  createRepairToken(options: RepairTokenOptions): Promise<{ link_token: string; expiration: string }>;
  exchangePublicToken(publicToken: string): Promise<{ item_id: string; access_token: string }>;
  /** Tells Plaid a connection is gone, so it stops billing for it. */
  removeItem(accessToken: string): Promise<void>;
}

/** Reading one connection's data, by its access token. */
export interface IPlaidSync {
  /** One page of transaction changes since `cursor` (none: from the start). */
  transactions(accessToken: string, page: { cursor?: string; count: number }): Promise<TransactionsSyncResponse>;
  /** The connection's accounts with fresh balances. */
  balances(accessToken: string): Promise<AccountBase[]>;
  /** Mortgage, card and student loan details, with the accounts they belong to. */
  liabilities(accessToken: string): Promise<LiabilitiesGetResponse>;
  /** Holdings and their securities, with the investment accounts. */
  holdings(accessToken: string): Promise<InvestmentsHoldingsGetResponse>;
  /** One page of buys, sells, dividends and deposits between two dates (YYYY-MM-DD). */
  investmentTransactions(
    accessToken: string,
    page: { start: string; end: string; count: number; offset: number },
  ): Promise<InvestmentsTransactionsGetResponse>;
}

export interface IPlaidClient {
  link: IPlaidLink;
  sync: IPlaidSync;
}

/** Calls only the offline scripts in server/scripts make. */
export interface IPlaidScripts {
  /** Which connection an access token belongs to (restore-tokens). */
  itemIdFor(accessToken: string): Promise<string>;
  /** A sandbox bank's public token, without Plaid Link (sandbox-link). */
  sandboxPublicToken(
    institutionId: string,
    products: string[],
    options?: { override_username?: string; override_password?: string },
  ): Promise<string>;
}
