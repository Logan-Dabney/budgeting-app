// The push_subscriptions table: the phones that get push notifications
// (domains/alerts/push.ts saves them, domains/alerts/alerts.ts createNotifier sends to them).
import type { PushSubscriptionRow } from '../types/push-subscription.ts';

export interface IReadonlyPushSubscriptionStore {
  getPushSubscriptions(): PushSubscriptionRow[];
}

export interface IPushSubscriptionStore extends IReadonlyPushSubscriptionStore {
  /** A phone subscribing again replaces its subscription. */
  upsertPushSubscription(endpoint: string, subscription: string): void;
  deletePushSubscription(endpoint: string): void;
}
