// Web push setup. iPhones get push for web apps added to the home screen
// (iOS 16.4 or newer). Keys come from the environment, or are made once and
// kept in the database. Sending goes through the push client (clients/webpush.ts),
// the only code that calls the web-push library.
import { dataFor } from '../../db/index.ts';
import { generateVapidKeys } from '../../clients/webpush.ts';
import type { VapidKeys } from '../../types/clients.ts';

/** The keys notifications are signed with, and the public one the app subscribes with. */
export function setupWebPush(db, config): { keys: VapidKeys; publicKey: string } {
  let publicKey = config.vapidPublicKey;
  let privateKey = config.vapidPrivateKey;
  if (!publicKey || !privateKey) {
    const saved = dataFor(db).settings.vapid.get();
    let keys = saved ? JSON.parse(saved) : null;
    if (!keys) {
      keys = generateVapidKeys();
      dataFor(db).settings.vapid.insert(JSON.stringify(keys));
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
