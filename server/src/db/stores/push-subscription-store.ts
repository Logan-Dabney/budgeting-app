// The push_subscriptions table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { IPushSubscriptionStore } from '../interfaces/push-subscription-store.ts';
import type { PushSubscriptionRow } from '../types/push-subscription.ts';
import { Statement } from '../statement.ts';

export class PushSubscriptionStore implements IPushSubscriptionStore {
  #all: Statement<[], PushSubscriptionRow>;
  #upsert: Statement<{ endpoint: string; subscription: string }>;
  #delete: Statement<[endpoint: string]>;

  constructor(db: DatabaseSync) {
    this.#all = new Statement(db, 'SELECT * FROM push_subscriptions');
    this.#upsert = new Statement(
      db,
      `INSERT INTO push_subscriptions (endpoint, subscription) VALUES (:endpoint, :subscription)
        ON CONFLICT(endpoint) DO UPDATE SET subscription = excluded.subscription`,
    );
    this.#delete = new Statement(db, 'DELETE FROM push_subscriptions WHERE endpoint = ?');
  }

  getPushSubscriptions(): PushSubscriptionRow[] {
    return this.#all.all();
  }

  upsertPushSubscription(endpoint: string, subscription: string): void {
    this.#upsert.run({ endpoint, subscription });
  }

  deletePushSubscription(endpoint: string): void {
    this.#delete.run(endpoint);
  }
}
