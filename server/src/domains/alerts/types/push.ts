// What the push service takes (domains/alerts/interfaces/push-service.ts).

/** The push settings from the environment; empty keys mean "make them once and keep them in the database". */
export type VapidConfig = {
  vapidPublicKey: string;
  vapidPrivateKey: string;
};

/** A phone's push subscription as the app sends it; checked, and cut down to what web push needs, before it is saved. */
export type PushSubscriptionInput = {
  endpoint?: unknown;
  expirationTime?: unknown;
  keys?: { p256dh?: unknown; auth?: unknown } | null;
};

/** What a notification is made from: an alert, or the test notification. */
export type PushAlert = {
  key?: string;
  kind: string;
  title: string;
  body: string;
  url?: string | null;
  /** Who it is for; everyone when left out. */
  person_id?: number | null;
};
