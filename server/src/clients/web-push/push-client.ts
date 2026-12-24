// Sending web push notifications: the only code that calls the web-push
// library. It knows nothing about the database or which subscriptions exist:
// the keys come in with each notification, and a failed send rejects with the
// library's own error, so the caller can read its statusCode (404 or 410: that
// subscription is gone).
import * as webpush from 'web-push';
import type { IPushClient } from './interfaces/push-client.ts';
import type { PushLibrary, VapidKeys } from './types/push-client.ts';

// How long a push service keeps a notification for a phone that is off.
const TTL_SECONDS = 60 * 60 * 24;
// How long to wait for a push service: phones are told one after the other.
const TIMEOUT_MS = 10_000;

/** A new VAPID key pair, for a server that has none yet. */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  return webpush.generateVAPIDKeys();
}

/** Throws if the library would refuse these keys, so bad keys stop the server at start, not at the first send. */
export function checkVapidKeys({ subject, publicKey, privateKey }: VapidKeys, library: PushLibrary = webpush) {
  library.setVapidDetails(subject, publicKey, privateKey);
}

export function createPushClient(library: PushLibrary = webpush): IPushClient {
  return {
    async send(subscription, payload, { subject, publicKey, privateKey }) {
      await library.sendNotification(subscription, payload, {
        TTL: TTL_SECONDS,
        timeout: TIMEOUT_MS,
        vapidDetails: { subject, publicKey, privateKey },
      });
    },
  };
}
