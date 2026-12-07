// The one place tests build stores and services: the same buildStores and buildServices the
// server runs with (src/wiring.ts), over a test database, with fakes (fakes.ts) for the outside
// services.
import type { DatabaseSync } from 'node:sqlite';
import { buildStores, buildServices } from '../src/wiring.ts';
import type { IPushClient } from '../src/clients/web-push/interfaces/push-client.ts';
import type { VapidConfig } from '../src/domains/alerts/interfaces/push-service.ts';
import { fakePush } from './fakes.ts';

/**
 * The stores and services for `db`. `push` is the push client the push service sends through
 * (a fake that records each notification unless given); `config` sets the push keys, which are
 * made and saved in the database when it leaves them empty, as on a new server.
 */
export function buildTestWiring(
  db: DatabaseSync,
  { push = fakePush(), config = {} }: { push?: IPushClient | null; config?: Partial<VapidConfig> } = {},
) {
  const stores = buildStores(db);
  const services = buildServices(
    stores,
    { push },
    { vapidSubject: 'mailto:test@example.com', vapidPublicKey: '', vapidPrivateKey: '', ...config },
  );
  return { stores, services };
}
