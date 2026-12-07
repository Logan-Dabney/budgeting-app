// The push_subscriptions table. Statements run inside whatever transaction the caller has open.
import type { IPushSubscriptionStore } from '../interfaces/push-subscription-store.ts';
import type { PushSubscriptionRow } from '../types/push-subscription.ts';
import type { Database } from '../database.ts';
import type { Statement } from '../statement.ts';

export class PushSubscriptionStore implements IPushSubscriptionStore {
  #all: Statement<[], PushSubscriptionRow>;
  #upsert: Statement<{ endpoint: string; subscription: string }>;
  #delete: Statement<[endpoint: string]>;

  constructor(db: Database) {
    this.#all = db.prepare('SELECT * FROM push_subscriptions');
    this.#upsert = db.prepare(`INSERT INTO push_subscriptions (endpoint, subscription) VALUES (:endpoint, :subscription)
        ON CONFLICT(endpoint) DO UPDATE SET subscription = excluded.subscription`);
    this.#delete = db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?');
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
