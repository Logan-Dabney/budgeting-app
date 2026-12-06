import { Configuration, PlaidApi, PlaidEnvironments } from 'plaid/legacy';
import { HttpError } from '../utils/http-errors.ts';

export function createPlaidClient({ plaidClientId, plaidSecret, plaidEnv }) {
  const configuration = new Configuration({
    basePath: PlaidEnvironments[plaidEnv],
    baseOptions: {
      headers: {
        'PLAID-CLIENT-ID': plaidClientId,
        'PLAID-SECRET': plaidSecret,
      },
    },
  });
  return wrapPlaidClient(new PlaidApi(configuration));
}

// What every failed Plaid call throws: a 502 for the app with Plaid's own
// message, and Plaid's error code. It carries nothing else from the request,
// so logging it can't leak the PLAID-SECRET header the raw error holds.
export class PlaidError extends HttpError {
  code: string;

  constructor(code, message) {
    super(502, message);
    this.code = code;
  }
}

// Turns Plaid's raw (axios) error into a PlaidError. Errors that never reached
// Plaid (no response, e.g. the network) are passed on as they are.
export function toPlaidError(err) {
  if (err instanceof PlaidError || !err?.response) return err;
  return new PlaidError(err.response.data?.error_code, describePlaidError(err));
}

// Every method of the client rethrows its failures as a PlaidError.
export function wrapPlaidClient(api) {
  return new Proxy(api, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (typeof value !== 'function') return value;
      return async (...args) => {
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
export function plaidErrorCode(err) {
  if (err instanceof PlaidError) return err.code;
  return err?.response?.data?.error_code;
}

export function describePlaidError(err) {
  if (err instanceof PlaidError) return err.message;
  const data = err?.response?.data;
  if (data?.error_code) return `${data.error_code}: ${data.error_message}`;
  return err?.message || String(err);
}
