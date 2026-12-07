// Where the server's parts are built, once, at startup (CONTRIBUTING.md, "Stores, services and
// names"): the stores, the outside services' clients, and the services that use them. index.ts
// calls these with the real database and settings; the tests call buildStores and buildServices
// through one helper (test/wiring.ts) with a test database and fakes. Nothing else builds a store
// or a service.
import type { DatabaseSync } from 'node:sqlite';
import { dataFor } from './db/index.ts';
import { TransactionRunner } from './db/transaction-runner.ts';
import type { ITransactionRunner } from './db/interfaces/transaction-runner.ts';
import { createServerPlaidClient } from './clients/plaid/plaid-client.ts';
import { createPushClient } from './clients/web-push/push-client.ts';
import { createAnthropicClient } from './clients/anthropic/claude-client.ts';
import { createRentCastClient } from './clients/rentcast/rentcast-client.ts';
import type { IPlaidClient } from './clients/plaid/interfaces/plaid-client.ts';
import type { IPushClient } from './clients/web-push/interfaces/push-client.ts';
import type { IClaudeClient } from './clients/anthropic/interfaces/claude-client.ts';
import type { IRentCastClient } from './clients/rentcast/interfaces/rentcast-client.ts';
import { PushService } from './domains/alerts/push-service.ts';
import { AlertService } from './domains/alerts/alert-service.ts';
import type { IPushService } from './domains/alerts/interfaces/push-service.ts';
import type { VapidConfig } from './domains/alerts/types/push.ts';
import type { IAlertService } from './domains/alerts/interfaces/alert-service.ts';
import type { loadConfig } from './config/config.ts';

type Config = ReturnType<typeof loadConfig>;

/**
 * Every store and report, and the transaction runner over the same connection.
 *
 * For now the stores and reports are the very instances of the legacy `data` bag
 * (dataFor(db) in db/index.ts), so code that still takes `data` and the services built here
 * share them. Follow-up PR 14 builds them here directly and deletes dataFor.
 */
export function buildStores(db: DatabaseSync) {
  const transactionRunner: ITransactionRunner = new TransactionRunner(db);
  return { ...dataFor(db), transactionRunner };
}
export type Stores = ReturnType<typeof buildStores>;

/** The outside services. Ask and home values are off (null) without their API keys. */
export type Clients = {
  plaid: IPlaidClient;
  push: IPushClient | null;
  claude: IClaudeClient | null;
  rentcast: IRentCastClient | null;
};

export function buildClients(config: Config): Clients {
  return {
    // Demo mode never calls Plaid, even with real Plaid keys set (createServerPlaidClient).
    plaid: createServerPlaidClient(config),
    push: createPushClient(),
    claude: config.anthropicApiKey
      ? createAnthropicClient({ apiKey: config.anthropicApiKey, model: config.anthropicModel })
      : null,
    rentcast: config.rentcastApiKey ? createRentCastClient({ apiKey: config.rentcastApiKey }) : null,
  };
}

/** Keyed by kind, like every dependency (CONTRIBUTING.md, "Names"): `alertService`, not `alerts`. */
export type Services = {
  pushService: IPushService;
  alertService: IAlertService;
};

/** The services, each handed only the stores, clients and services it uses. */
export function buildServices(stores: Stores, clients: Pick<Clients, 'push'>, config: VapidConfig): Services {
  // Makes and saves the web push keys if the environment and the database have none.
  const pushService = new PushService({
    vapidKeyStore: stores.settings.vapid,
    pushSubscriptionStore: stores.pushSubscriptions,
    pushClient: clients.push,
    vapidConfig: config,
  });
  const alertService = new AlertService({
    alertStore: stores.alerts,
    alertReport: stores.reports.alerts,
    transactionReport: stores.reports.transactions,
    readonlyTransactionStore: stores.transactions,
    pushService,
    // Temporary, until follow-up PRs 12-13 turn budget, planning and settings into services.
    legacyData: stores,
  });
  return { pushService, alertService };
}
