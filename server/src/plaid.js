import { Configuration, PlaidApi, PlaidEnvironments } from 'plaid/legacy';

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
  return new PlaidApi(configuration);
}

// Pull Plaid's error code out of an axios error, if there is one.
export function plaidErrorCode(err) {
  return err?.response?.data?.error_code;
}

export function describePlaidError(err) {
  const data = err?.response?.data;
  if (data?.error_code) return `${data.error_code}: ${data.error_message}`;
  return err?.message || String(err);
}
