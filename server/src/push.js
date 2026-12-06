// Web push setup. iPhones get push for web apps added to the home screen
// (iOS 16.4 or newer). Keys come from the environment, or are made once and
// kept in the database.
import * as webpush from 'web-push';
import { dataFor } from './db/index.ts';

export function setupWebPush(db, config) {
  let publicKey = config.vapidPublicKey;
  let privateKey = config.vapidPrivateKey;
  if (!publicKey || !privateKey) {
    const saved = dataFor(db).settings.vapid.get();
    let keys = saved ? JSON.parse(saved) : null;
    if (!keys) {
      keys = webpush.generateVAPIDKeys();
      dataFor(db).settings.vapid.insert(JSON.stringify(keys));
    }
    ({ publicKey, privateKey } = keys);
  }
  webpush.setVapidDetails(config.vapidSubject, publicKey, privateKey);
  return { webpush, publicKey };
}
