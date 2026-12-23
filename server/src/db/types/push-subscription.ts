// Rows of the push_subscriptions table: the phones that get push notifications.

/** A push_subscriptions row. */
export type PushSubscriptionRow = {
  endpoint: string;
  /** Who turned notifications on, last. */
  person_id: number;
  /** JSON from PushManager.subscribe(). */
  subscription: string;
  created_at: string;
};

/** A phone as its person sees it: without the keys notifications are encrypted with. */
export type PushPhone = Pick<PushSubscriptionRow, 'endpoint' | 'created_at'>;

/** A phone turning notifications on. */
export type NewPushSubscription = Omit<PushSubscriptionRow, 'created_at'>;
