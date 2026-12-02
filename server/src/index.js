import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { createPlaidClient, describePlaidError } from './plaid.js';
import { createApp } from './app.js';
import { syncAll } from './sync.js';

const config = loadConfig();
const db = openDatabase(config.databasePath);
const plaid = createPlaidClient(config);
const app = createApp({ db, plaid, config });

app.listen(config.port, () => {
  console.log(`Budget server listening on http://localhost:${config.port} (Plaid ${config.plaidEnv})`);
});

if (config.autoSyncHours > 0) {
  setInterval(async () => {
    try {
      console.log('Auto-sync:', JSON.stringify(await syncAll(db, plaid, config.encryptionKey)));
    } catch (err) {
      console.error('Auto-sync failed:', describePlaidError(err));
    }
  }, config.autoSyncHours * 60 * 60 * 1000).unref();
}
