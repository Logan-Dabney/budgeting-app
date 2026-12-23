// The push_subscriptions table. Statements run inside whatever transaction the caller has open.
import type { IPushSubscriptionStore } from '../interfaces/push-subscription-store.ts';
import type { NewPushSubscription, PushSubscriptionRow } from '../types/push-subscription.ts';
import { BaseStore } from './base-store.ts';

export class PushSubscriptionStore extends BaseStore implements IPushSubscriptionStore {
  #all = this.db.prepare<[], PushSubscriptionRow>('SELECT * FROM push_subscriptions');
  #upsert = this.db.prepare<NewPushSubscription>(`INSERT INTO push_subscriptions (endpoint, person_id, subscription)
        VALUES (:endpoint, :person_id, :subscription)
        ON CONFLICT(endpoint) DO UPDATE SET person_id = excluded.person_id, subscription = excluded.subscription`);
  #delete = this.db.prepare<[endpoint: string]>('DELETE FROM push_subscriptions WHERE endpoint = ?');
  #deleteOf = this.db.prepare<{ personId: number; endpoint: string }>(
    'DELETE FROM push_subscriptions WHERE endpoint = :endpoint AND person_id = :personId',
  );

  getPushSubscriptions(): PushSubscriptionRow[] {
    return this.#all.all();
  }

  upsertPushSubscription(subscription: NewPushSubscription): void {
    this.#upsert.run({
      endpoint: subscription.endpoint,
      person_id: subscription.person_id,
      subscription: subscription.subscription,
    });
  }

  deletePushSubscription(endpoint: string): void {
    this.#delete.run(endpoint);
  }

  deletePushSubscriptionOf(personId: number, endpoint: string): void {
    this.#deleteOf.run({ personId, endpoint });
  }
}
