// Plaid: the only code that calls Plaid's SDK. The rest of the server gets the
// narrow IPlaidClient (interfaces/plaid-client.ts) built here, never the SDK client.
import { Configuration, PlaidApi, PlaidEnvironments } from 'plaid/legacy';
import type { CountryCode, Products } from 'plaid/legacy';
import { HttpError, errorMessage } from '../../utils/http-errors.ts';
import { isObject } from '../../utils/values.ts';
import type { IPlaidClient, IPlaidScripts } from './interfaces/plaid-client.ts';
import type { PlaidSdk, RawPlaidError } from './types/plaid-client.ts';

/** The client for the configured Plaid environment, plus what the offline scripts use. */
export function createPlaidClient({
  plaidClientId,
  plaidSecret,
  plaidEnv,
}: {
  plaidClientId: string;
  plaidSecret: string;
  plaidEnv: string;
}): IPlaidClient & { scripts: IPlaidScripts } {
  const configuration = new Configuration({
    basePath: PlaidEnvironments[plaidEnv],
    baseOptions: {
      headers: {
        'PLAID-CLIENT-ID': plaidClientId,
        'PLAID-SECRET': plaidSecret,
      },
    },
  });
  return plaidClient(new PlaidApi(configuration));
}

/** The narrow client over an SDK client (the real one, or a test's stand-in). */
export function plaidClient(sdk: Partial<PlaidSdk>): IPlaidClient & { scripts: IPlaidScripts } {
  const api = wrapPlaidClient(sdk) as PlaidSdk;
  // What every link token asks for, whether it links a bank or signs in to one again.
  const linkTokenBase = {
    user: { client_user_id: 'owner' },
    client_name: 'Budget',
    language: 'en',
    country_codes: ['US' as CountryCode],
  };
  return {
    link: {
      async createLinkToken({ products, optional_products, days_requested, redirect_uri }) {
        const { data } = await api.linkTokenCreate({
          ...linkTokenBase,
          products: products as Products[],
          ...(optional_products ? { optional_products: optional_products as Products[] } : {}),
          ...(days_requested ? { transactions: { days_requested } } : {}),
          ...(redirect_uri ? { redirect_uri } : {}),
        });
        return { link_token: data.link_token, expiration: data.expiration };
      },
      // No products: Plaid takes them from the connection.
      async createRepairToken({ access_token, redirect_uri }) {
        const { data } = await api.linkTokenCreate({
          ...linkTokenBase,
          access_token,
          ...(redirect_uri ? { redirect_uri } : {}),
        });
        return { link_token: data.link_token, expiration: data.expiration };
      },
      async exchangePublicToken(publicToken) {
        const { data } = await api.itemPublicTokenExchange({ public_token: publicToken });
        return { item_id: data.item_id, access_token: data.access_token };
      },
      async removeItem(accessToken) {
        await api.itemRemove({ access_token: accessToken });
      },
    },
    sync: {
      async transactions(accessToken, { cursor, count }) {
        return (await api.transactionsSync({ access_token: accessToken, cursor, count })).data;
      },
      async balances(accessToken) {
        return (await api.accountsGet({ access_token: accessToken })).data.accounts;
      },
      async liabilities(accessToken) {
        return (await api.liabilitiesGet({ access_token: accessToken })).data;
      },
      async holdings(accessToken) {
        return (await api.investmentsHoldingsGet({ access_token: accessToken })).data;
      },
      async investmentTransactions(accessToken, { start, end, count, offset }) {
        const { data } = await api.investmentsTransactionsGet({
          access_token: accessToken,
          start_date: start,
          end_date: end,
          options: { count, offset },
        });
        return data;
      },
    },
    scripts: {
      async itemIdFor(accessToken) {
        return (await api.itemGet({ access_token: accessToken })).data.item.item_id;
      },
      async sandboxPublicToken(institutionId, products, options) {
        const { data } = await api.sandboxPublicTokenCreate({
          institution_id: institutionId,
          initial_products: products as Products[],
          ...(options ? { options } : {}),
        });
        return data.public_token;
      },
    },
  };
}

/** What linking and syncing answer without Plaid keys. */
export const NO_PLAID_KEYS = 'Plaid keys are missing. Add them in Settings > Keys and services.';

/**
 * The client the server runs with. Demo mode gets the offline client even when
 * real Plaid keys are set: its made-up connections have nothing at Plaid. So does a server
 * without Plaid keys, which runs with linking and syncing off.
 */
export function createServerPlaidClient(config: {
  demo: boolean;
  plaidClientId: string;
  plaidSecret: string;
  plaidEnv: string;
}): IPlaidClient {
  if (config.demo) return offlinePlaidClient('Plaid is off in demo mode.');
  if (!config.plaidClientId || !config.plaidSecret) return offlinePlaidClient(NO_PLAID_KEYS);
  return createPlaidClient(config);
}

/**
 * A Plaid client for a server that has no Plaid (demo mode, or no keys): every call
 * fails the way a failed Plaid call does.
 */
export function offlinePlaidClient(message: string): IPlaidClient {
  const fail = async (): Promise<never> => {
    throw new PlaidError('PLAID_OFF', message);
  };
  return {
    link: { createLinkToken: fail, createRepairToken: fail, exchangePublicToken: fail, removeItem: fail },
    sync: { transactions: fail, balances: fail, liabilities: fail, holdings: fail, investmentTransactions: fail },
  };
}

// What every failed Plaid call throws: a 502 for the app with Plaid's own
// message, and Plaid's error code. It carries nothing else from the request,
// so logging it can't leak the PLAID-SECRET header the raw error holds.
export class PlaidError extends HttpError {
  /** Plaid's error code; undefined when Plaid's answer had none. */
  code: string | undefined;

  constructor(code: string | undefined, message: string) {
    super(502, message);
    this.code = code;
  }
}

function isRawPlaidError(err: unknown): err is RawPlaidError {
  return isObject(err) && Boolean(err.response);
}

// Turns Plaid's raw (axios) error into a PlaidError. Errors that never reached
// Plaid (no response, e.g. the network) are passed on as they are.
export function toPlaidError(err: unknown): unknown {
  if (err instanceof PlaidError || !isRawPlaidError(err)) return err;
  return new PlaidError(err.response.data?.error_code, describePlaidError(err));
}

// Every method of the client rethrows its failures as a PlaidError.
export function wrapPlaidClient<T extends object>(api: T): T {
  return new Proxy(api, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (typeof value !== 'function') return value;
      return async (...args: unknown[]) => {
        try {
          return await value.apply(target, args);
        } catch (err) {
          throw toPlaidError(err);
        }
      };
    },
  });
}

// Plaid's error code, from a PlaidError or a raw Plaid error.
export function plaidErrorCode(err: unknown): string | undefined {
  if (err instanceof PlaidError) return err.code;
  return isRawPlaidError(err) ? err.response.data?.error_code : undefined;
}

export function describePlaidError(err: unknown): string {
  if (err instanceof PlaidError) return err.message;
  const data = isRawPlaidError(err) ? err.response.data : undefined;
  if (data?.error_code) return `${data.error_code}: ${data.error_message}`;
  return errorMessage(err);
}
