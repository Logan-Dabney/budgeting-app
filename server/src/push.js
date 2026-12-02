// Web push setup. iPhones get push for web apps added to the home screen
// (iOS 16.4 or newer). Keys come from the environment, or are made once and
// kept in the database.
import * as webpush from 'web-push';

export function setupWebPush(db, config) {
  let publicKey = config.vapidPublicKey;
  let privateKey = config.vapidPrivateKey;
  if (!publicKey || !privateKey) {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'vapid'").get();
    let keys = row ? JSON.parse(row.value) : null;
    if (!keys) {
      keys = webpush.generateVAPIDKeys();
      db.prepare("INSERT INTO settings (key, value) VALUES ('vapid', ?)").run(JSON.stringify(keys));
    }
    ({ publicKey, privateKey } = keys);
  }
  webpush.setVapidDetails(config.vapidSubject, publicKey, privateKey);
  return { webpush, publicKey };
}
