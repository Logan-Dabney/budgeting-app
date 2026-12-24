// The push_subscriptions table. Statements run inside whatever transaction the caller has open.
import type { IPushSubscriptionStore } from '../interfaces/push-subscription-store.ts';
import type { NewPushSubscription, PushPhone, PushSubscriptionRow } from '../types/push-subscription.ts';
import { BaseStore } from './base-store.ts';

export class PushSubscriptionStore extends BaseStore implements IPushSubscriptionStore {
  #all = this.db.prepare<[], PushSubscriptionRow>('SELECT * FROM push_subscriptions');
  #phonesOf = this.db.prepare<[personId: number], PushPhone>(
    'SELECT endpoint, created_at FROM push_subscriptions WHERE person_id = ?',
  );
  #upsert = this.db.prepare<NewPushSubscription>(`INSERT INTO push_subscriptions (endpoint, person_id, subscription)
        VALUES (:endpoint, :person_id, :subscription)
        ON CONFLICT(endpoint) DO UPDATE SET person_id = excluded.person_id, subscription = excluded.subscription`);
  #delete = this.db.prepare<[endpoint: string]>('DELETE FROM push_subscriptions WHERE endpoint = ?');
  #deleteOf = this.db.prepare<{ personId: number; endpoint: string }>(
    'DELETE FROM push_subscriptions WHERE endpoint = :endpoint AND person_id = :personId',
  );
  #deleteOfPerson = this.db.prepare<[personId: number], PushSubscriptionRow>(
    'DELETE FROM push_subscriptions WHERE person_id = ? RETURNING *',
  );

  getPushSubscriptions(): PushSubscriptionRow[] {
    return this.#all.all();
  }

  getPushPhonesOf(personId: number): PushPhone[] {
    return this.#phonesOf.all(personId);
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

  deletePushSubscriptionsOf(personId: number): PushSubscriptionRow[] {
    return this.#deleteOfPerson.all(personId);
  }
}
