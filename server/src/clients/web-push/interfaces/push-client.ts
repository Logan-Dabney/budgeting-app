// What the server asks of the web-push library: the interface push-client.ts
// fills. Interfaces only; the shapes are in ../types/.
import type { PushSubscription } from 'web-push';
import type { VapidKeys } from '../types/push-client.ts';

export interface IPushClient {
  /**
   * Sends one notification. A failure rejects with an error whose
   * `statusCode` is the push service's answer: 404 or 410 means that
   * subscription is gone.
   */
  send(subscription: PushSubscription, payload: string, keys: VapidKeys): Promise<void>;
}
