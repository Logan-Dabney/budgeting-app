// Rows of the push_subscriptions table: the phones that get push notifications.

/** A push_subscriptions row. */
export type PushSubscriptionRow = {
  endpoint: string;
  /** JSON from PushManager.subscribe(). */
  subscription: string;
  created_at: string;
};
