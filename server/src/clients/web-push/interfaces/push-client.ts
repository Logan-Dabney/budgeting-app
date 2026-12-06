// What the server asks of the web-push library: the interface push-client.ts
// fills. Types only.
import type { PushSubscription } from 'web-push';

/** The VAPID keys every notification is signed with; `subject` is the contact address push services see. */
export type VapidKeys = {
  subject: string;
  publicKey: string;
  privateKey: string;
};

export interface IPushClient {
  /**
   * Sends one notification. A failure rejects with an error whose
   * `statusCode` is the push service's answer: 404 or 410 means that
   * subscription is gone.
   */
  send(subscription: PushSubscription, payload: string, keys: VapidKeys): Promise<void>;
}
