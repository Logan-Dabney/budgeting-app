// Stand-ins for the outside services, shaped like their interfaces in
// src/types/clients.ts. Each records what it was asked; a call a test didn't
// set up fails the way a failed call to the real service does.
import { PlaidError } from '../src/clients/plaid.ts';
import type { PlaidClient, PlaidLink, PlaidSync, PushClient } from '../src/types/clients.ts';

/** A Plaid client: pass the methods the test expects; any other call is recorded and fails. */
export function fakePlaid({ link = {}, sync = {} }: { link?: Partial<PlaidLink>; sync?: Partial<PlaidSync> } = {}) {
  const calls: string[] = [];
  const unexpected = (name: string) => async (): Promise<never> => {
    calls.push(name);
    throw new PlaidError('UNEXPECTED', `The test did not expect Plaid's ${name}`);
  };
  const client: PlaidClient & { calls: string[] } = {
    calls,
    link: {
      createLinkToken: unexpected('link.createLinkToken'),
      exchangePublicToken: unexpected('link.exchangePublicToken'),
      removeItem: unexpected('link.removeItem'),
      ...link,
    },
    sync: {
      transactions: unexpected('sync.transactions'),
      balances: unexpected('sync.balances'),
      liabilities: unexpected('sync.liabilities'),
      holdings: unexpected('sync.holdings'),
      investmentTransactions: unexpected('sync.investmentTransactions'),
      ...sync,
    },
  };
  return client;
}

/** A push client that records each notification; `fail` maps endpoints to the status their push service answers. */
export function fakePush(fail: Record<string, number> = {}) {
  const sent: Parameters<PushClient['send']>[] = [];
  const client: PushClient & { sent: typeof sent } = {
    sent,
    async send(subscription, payload, keys) {
      sent.push([subscription, payload, keys]);
      const statusCode = fail[subscription.endpoint];
      if (statusCode) throw Object.assign(new Error('Push failed'), { statusCode });
    },
  };
  return client;
}
