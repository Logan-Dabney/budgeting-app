// What the server asks of each outside service: the narrow interfaces the
// clients in src/clients/ fill. Routes, jobs and domains name a client by its
// type from here, so they never import a client (or its SDK) to do so, and
// tests and demo mode can hand in a fake that fits. Types only.
import type {
  AccountBase,
  InvestmentsHoldingsGetResponse,
  InvestmentsTransactionsGetResponse,
  LiabilitiesGetResponse,
  TransactionsSyncResponse,
} from 'plaid/legacy';
import type { PushSubscription } from 'web-push';

// ---- Plaid -------------------------------------------------------------------
// Every failed call rejects with a PlaidError (clients/plaid.ts): Plaid's error
// code and message, never the request (which holds the PLAID-SECRET header).

/** What Plaid Link asks for: the products a connection needs and may have. */
export interface LinkTokenOptions {
  products: string[];
  optional_products?: string[];
  /** How far back to fetch transactions on the first sync. */
  days_requested?: number;
  redirect_uri?: string;
}

/** Linking a bank: the app opens Plaid Link, then the public token is traded for an access token. */
export interface PlaidLink {
  createLinkToken(options: LinkTokenOptions): Promise<{ link_token: string; expiration: string }>;
  exchangePublicToken(publicToken: string): Promise<{ item_id: string; access_token: string }>;
  /** Tells Plaid a connection is gone, so it stops billing for it. */
  removeItem(accessToken: string): Promise<void>;
}

/** Reading one connection's data, by its access token. */
export interface PlaidSync {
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

export interface PlaidClient {
  link: PlaidLink;
  sync: PlaidSync;
}

// ---- Web push ----------------------------------------------------------------

/** The VAPID keys every notification is signed with; `subject` is the contact address push services see. */
export interface VapidKeys {
  subject: string;
  publicKey: string;
  privateKey: string;
}

export interface PushClient {
  /**
   * Sends one notification. A failure rejects with an error whose
   * `statusCode` is the push service's answer: 404 or 410 means that
   * subscription is gone.
   */
  send(subscription: PushSubscription, payload: string, keys: VapidKeys): Promise<void>;
}
