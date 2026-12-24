// Stand-ins for the outside services, shaped like their interfaces in
// src/clients/<service>/interfaces/. Each records what it was asked; a call a test didn't
// set up fails the way a failed call to the real service does.
import { PlaidError } from '../src/clients/plaid/plaid-client.ts';
import type { IPlaidClient, IPlaidLink, IPlaidSync } from '../src/clients/plaid/interfaces/plaid-client.ts';
import { SimplefinError } from '../src/clients/simplefin/simplefin-client.ts';
import type { ISimplefinClient } from '../src/clients/simplefin/interfaces/simplefin-client.ts';
import type { SimplefinAnswer, SimplefinQuery } from '../src/clients/simplefin/types/simplefin-client.ts';
import type { ILogService } from '../src/domains/logging/interfaces/log-service.ts';
import type { LogLevel } from '../src/domains/logging/types/log.ts';
import type { IPushClient } from '../src/clients/web-push/interfaces/push-client.ts';

/** A Plaid client: pass the methods the test expects; any other call is recorded and fails. */
export function fakePlaid({ link = {}, sync = {} }: { link?: Partial<IPlaidLink>; sync?: Partial<IPlaidSync> } = {}) {
  const calls: string[] = [];
  const unexpected = (name: string) => async (): Promise<never> => {
    calls.push(name);
    throw new PlaidError('UNEXPECTED', `The test did not expect Plaid's ${name}`);
  };
  const client: IPlaidClient & { calls: string[] } = {
    calls,
    link: {
      createLinkToken: unexpected('link.createLinkToken'),
      createRepairToken: unexpected('link.createRepairToken'),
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

/**
 * A SimpleFIN client that hands out `accessUrl` for any token and gives each request's query to
 * `answer`; without one, every request fails.
 */
export function fakeSimplefin({
  accessUrl = 'https://user:pass@beta-bridge.simplefin.org/simplefin',
  answer = () => {
    throw new SimplefinError('The test did not expect a SimpleFIN request');
  },
}: { accessUrl?: string; answer?: (query: SimplefinQuery) => SimplefinAnswer | Promise<SimplefinAnswer> } = {}) {
  const queries: SimplefinQuery[] = [];
  const client: ISimplefinClient & { queries: SimplefinQuery[] } = {
    queries,
    claimAccessUrl: async () => accessUrl,
    async getAccounts(_accessUrl, query) {
      queries.push(query);
      return answer(query);
    },
  };
  return client;
}

/** A push client that records each notification; `fail` maps endpoints to the status their push service answers. */
export function fakePush(fail: Record<string, number> = {}) {
  const sent: Parameters<IPushClient['send']>[] = [];
  const client: IPushClient & { sent: typeof sent } = {
    sent,
    async send(subscription, payload, keys) {
      sent.push([subscription, payload, keys]);
      const statusCode = fail[subscription.endpoint];
      if (statusCode) throw Object.assign(new Error('Push failed'), { statusCode });
    },
  };
  return client;
}

/** A log that keeps what it is told, in `lines`, instead of printing it. */
export function fakeLog() {
  const lines: { level: LogLevel; message: string; err?: unknown }[] = [];
  const add = (level: LogLevel) => (message: string, err?: unknown) =>
    void lines.push({ level, message, ...(err === undefined ? {} : { err }) });
  const log: ILogService & { lines: typeof lines } = {
    lines,
    logError: add('error'),
    logWarning: add('warning'),
    logInfo: add('info'),
    getRecentProblems: () => [],
  };
  return log;
}
export type FakeLog = ReturnType<typeof fakeLog>;
