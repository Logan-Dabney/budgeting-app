// The push_subscriptions table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { IPushSubscriptionStore } from '../interfaces/push-subscription-store.ts';
import type { PushSubscriptionRow } from '../types/push-subscription.ts';
import { rows } from '../rows.ts';

export class PushSubscriptionStore implements IPushSubscriptionStore {
  #all: StatementSync;
  #upsert: StatementSync;
  #delete: StatementSync;

  constructor(db: DatabaseSync) {
    this.#all = db.prepare('SELECT * FROM push_subscriptions');
    this.#upsert = db.prepare(
      `INSERT INTO push_subscriptions (endpoint, subscription) VALUES (:endpoint, :subscription)
        ON CONFLICT(endpoint) DO UPDATE SET subscription = excluded.subscription`,
    );
    this.#delete = db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?');
  }

  getPushSubscriptions(): PushSubscriptionRow[] {
    return rows<PushSubscriptionRow>(this.#all.all());
  }

  upsertPushSubscription(endpoint: string, subscription: string): void {
    this.#upsert.run({ endpoint, subscription });
  }

  deletePushSubscription(endpoint: string): void {
    this.#delete.run(endpoint);
  }
}
