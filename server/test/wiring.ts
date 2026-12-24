// The one place tests build stores and services: the same buildStores and buildServices the
// server runs with (src/wiring.ts), over a test database, with fakes (fakes.ts) for the outside
// services.
import type { DatabaseSync } from 'node:sqlite';
import { buildStores, buildConfigService, buildServices } from '../src/wiring.ts';
import type { ServiceConfig } from '../src/wiring.ts';
import type { IPlaidClient } from '../src/clients/plaid/interfaces/plaid-client.ts';
import type { IPushClient } from '../src/clients/web-push/interfaces/push-client.ts';
import type { IClaudeClient } from '../src/clients/anthropic/interfaces/claude-client.ts';
import type { IRentCastClient } from '../src/clients/rentcast/interfaces/rentcast-client.ts';
import type { FakeLog } from './fakes.ts';
import type { ISimplefinClient } from '../src/clients/simplefin/interfaces/simplefin-client.ts';
import { fakeLog, fakePlaid, fakePush, fakeSimplefin } from './fakes.ts';

/** The owner is made with the database (0009_add_people.sql), so they are always the first. */
export const OWNER_ID = 1;

// The store tests (test/db/) take the stores and reports alone, as the server builds them.
export { buildStores } from '../src/wiring.ts';

// Used when a test doesn't set its own: the services that encrypt or sign need one.
const TEST_ENCRYPTION_KEY = Buffer.alloc(32, 7);

/**
 * The stores and services for `db`. `push` is the push client the push service sends through
 * (a fake that records each notification unless given); `plaid` and `simplefin` fakes that fail any call
 * the test didn't set up; `claude` and `rentcast` are off unless given. `config` is the server
 * settings the services read (the same one a test hands createApp); the push keys are made and
 * saved in the database when it leaves them empty, as on a new server. `now` is the clock: what
 * the date service, and so every "today", reads.
 */
export function buildTestWiring(
  db: DatabaseSync,
  {
    push = fakePush(),
    plaid = fakePlaid(),
    simplefin = fakeSimplefin(),
    claude = null,
    rentcast = null,
    config = {},
    logService = fakeLog(),
    now,
  }: {
    push?: IPushClient | null;
    plaid?: IPlaidClient;
    simplefin?: ISimplefinClient;
    claude?: IClaudeClient | null;
    rentcast?: IRentCastClient | null;
    config?: Partial<ServiceConfig> & Record<string, unknown>;
    logService?: FakeLog;
    now?: () => Date;
  } = {},
) {
  const stores = buildStores(db);
  const services = buildServices(
    stores,
    {
      getPlaid: () => plaid,
      getSimplefin: () => simplefin,
      push,
      getClaude: () => claude,
      getRentcast: () => rentcast,
    },
    () =>
      ({
        vapidSubject: 'mailto:test@example.com',
        vapidPublicKey: '',
        vapidPrivateKey: '',
        encryptionKey: TEST_ENCRYPTION_KEY,
        appPasscode: 'test-pass',
        ...config,
      }) as ServiceConfig,
    logService,
    now,
  );
  const configService = buildConfigService(stores, {
    ENCRYPTION_KEY: TEST_ENCRYPTION_KEY.toString('base64'),
    APP_PASSCODE: 'a-test-passcode',
    PLAID_CLIENT_ID: 'id',
    PLAID_SECRET: 'secret',
  });
  return { stores, services, configService, logService };
}

/** The stores and services the scheduled tick (jobs/scheduler.ts) is handed, as index.ts hands them. */
export function tickDeps({ stores, services, configService, logService }: ReturnType<typeof buildTestWiring>) {
  return {
    readonlyNetWorthSnapshotStore: stores.netWorthSnapshots,
    netWorthService: services.netWorthService,
    homeValueService: services.homeValueService,
    monthlyReportService: services.monthlyReportService,
    yearReviewService: services.yearReviewService,
    backupService: services.backupService,
    alertService: services.alertService,
    pushService: services.pushService,
    budgetSettingsService: services.budgetSettingsService,
    receiptService: services.receiptService,
    configService,
    dateService: services.dateService,
    logService,
  };
}
