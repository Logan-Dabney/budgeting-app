// What the push service takes (domains/alerts/interfaces/push-service.ts).

/** The push settings from the environment; empty keys mean "make them once and keep them in the database". */
export type VapidConfig = {
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
};

/** What a notification is made from: an alert, or the test notification. */
export type PushAlert = {
  key?: string;
  kind: string;
  title: string;
  body: string;
  url?: string | null;
};
