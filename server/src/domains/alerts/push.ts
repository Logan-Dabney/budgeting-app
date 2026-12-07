// Web push setup. iPhones get push for web apps added to the home screen
// (iOS 16.4 or newer). Keys come from the environment, or are made once and
// kept in the database. Sending goes through the push client (clients/web-push/push-client.ts),
// the only code that calls the web-push library.
import { generateVapidKeys } from '../../clients/web-push/push-client.ts';
import { badRequest } from '../../utils/http-errors.ts';
import type { VapidKeys } from '../../clients/web-push/interfaces/push-client.ts';
import type { Data } from '../../db/index.ts';

/** The keys notifications are signed with, and the public one the app subscribes with. */
export function setupWebPush(data: Data, config): { keys: VapidKeys; publicKey: string } {
  let publicKey = config.vapidPublicKey;
  let privateKey = config.vapidPrivateKey;
  if (!publicKey || !privateKey) {
    const saved = data.settings.vapid.getVapidKeys();
    let keys = saved ? JSON.parse(saved) : null;
    if (!keys) {
      keys = generateVapidKeys();
      data.settings.vapid.insertVapidKeys(JSON.stringify(keys));
    }
    ({ publicKey, privateKey } = keys);
  }
  return { keys: { subject: config.vapidSubject, publicKey, privateKey }, publicKey };
}

// The server posts notifications to whatever endpoint a subscription names,
// so only accept the real browser push services (Apple for iPhone).
const PUSH_HOSTS = [
  /^web\.push\.apple\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

export function isPushEndpoint(endpoint) {
  let url;
  try {
    url = new URL(String(endpoint));
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  return PUSH_HOSTS.some((re) => re.test(url.hostname));
}

// Saves a phone's push subscription, keeping only the fields web push needs.
export function subscribePush(data: Data, sub) {
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
    throw badRequest('A push subscription is required');
  }
  if (!isPushEndpoint(sub.endpoint)) {
    throw badRequest('That is not a known push service');
  }
  const clean = {
    endpoint: String(sub.endpoint),
    expirationTime: sub.expirationTime ?? null,
    keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) },
  };
  data.pushSubscriptions.upsertPushSubscription(clean.endpoint, JSON.stringify(clean));
}

export function unsubscribePush(data: Data, endpoint) {
  if (endpoint) data.pushSubscriptions.deletePushSubscription(endpoint);
}
