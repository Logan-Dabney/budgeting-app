// Sending web push notifications: the only code that calls the web-push
// library. It knows nothing about the database or which subscriptions exist:
// the keys come in, and a failed send rejects with the library's own error,
// so the caller can read its statusCode (404 or 410: that subscription is gone).
import * as webpush from 'web-push';
import type { PushSubscription, RequestOptions, SendResult, VapidKeys } from 'web-push';

/** The parts of the web-push library a sender uses (tests pass their own). */
export type PushLibrary = Pick<typeof webpush, 'setVapidDetails' | 'sendNotification'>;

export interface PushSender {
  sendNotification(subscription: PushSubscription, payload: string, options?: RequestOptions): Promise<SendResult>;
}

/** A new VAPID key pair, for a server that has none yet. */
export function generateVapidKeys(): VapidKeys {
  return webpush.generateVAPIDKeys();
}

/** Signs every notification with these keys; `subject` is the contact address push services see. */
export function createPushSender(
  { subject, publicKey, privateKey }: { subject: string; publicKey: string; privateKey: string },
  library: PushLibrary = webpush,
): PushSender {
  library.setVapidDetails(subject, publicKey, privateKey);
  return {
    sendNotification: (subscription, payload, options) => library.sendNotification(subscription, payload, options),
  };
}
