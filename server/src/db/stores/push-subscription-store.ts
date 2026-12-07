// The push_subscriptions table. Statements run inside whatever transaction the caller has open.
import type { IPushSubscriptionStore } from '../interfaces/push-subscription-store.ts';
import type { PushSubscriptionRow } from '../types/push-subscription.ts';
import { UsesDatabase } from '../database.ts';

export class PushSubscriptionStore extends UsesDatabase implements IPushSubscriptionStore {
  #all = this.db.prepare<[], PushSubscriptionRow>('SELECT * FROM push_subscriptions');
  #upsert = this.db.prepare<{
    endpoint: string;
    subscription: string;
  }>(`INSERT INTO push_subscriptions (endpoint, subscription) VALUES (:endpoint, :subscription)
        ON CONFLICT(endpoint) DO UPDATE SET subscription = excluded.subscription`);
  #delete = this.db.prepare<[endpoint: string]>('DELETE FROM push_subscriptions WHERE endpoint = ?');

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
