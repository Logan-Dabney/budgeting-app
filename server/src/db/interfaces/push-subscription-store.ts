// The push_subscriptions table: the phones that get push notifications
// (domains/alerts/push-service.ts saves them and sends to them).
import type { NewPushSubscription, PushPhone, PushSubscriptionRow } from '../types/push-subscription.ts';

export interface IReadonlyPushSubscriptionStore {
  getPushSubscriptions(): PushSubscriptionRow[];
  getPushPhonesOf(personId: number): PushPhone[];
}

export interface IPushSubscriptionStore extends IReadonlyPushSubscriptionStore {
  /** A phone subscribing again replaces its subscription, and is then `person_id`'s, whoever had it before. */
  upsertPushSubscription(subscription: NewPushSubscription): void;
  /** Whoever's it is: the push service says the phone is gone. */
  deletePushSubscription(endpoint: string): void;
  deletePushSubscriptionOf(personId: number, endpoint: string): void;
  /** All of a person's phones; returns the deleted rows. */
  deletePushSubscriptionsOf(personId: number): PushSubscriptionRow[];
}
