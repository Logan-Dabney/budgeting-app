import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { createPlaidClient, describePlaidError } from './plaid.js';
import { createApp } from './app.js';
import { syncAll } from './sync.js';
import { setupWebPush } from './push.js';
import { createNotifier } from './alerts.js';
import { afterSync, scheduledTick } from './jobs.js';
import Anthropic from '@anthropic-ai/sdk';
import { createAsk, DEFAULT_MODEL } from './ask.js';

const config = loadConfig();
const db = openDatabase(config.databasePath);
const plaid = createPlaidClient(config);
const push = setupWebPush(db, config);
const notifier = createNotifier(db, push.webpush);
const ask = config.anthropicApiKey
  ? createAsk({ client: new Anthropic({ apiKey: config.anthropicApiKey }), model: config.anthropicModel || DEFAULT_MODEL })
  : null;
const app = createApp({ db, plaid, config, notifier, pushPublicKey: push.publicKey, ask });

app.listen(config.port, config.host, () => {
  console.log(`Budget server listening on http://${config.host}:${config.port} (Plaid ${config.plaidEnv})`);
});

if (config.autoSyncHours > 0) {
  setInterval(async () => {
    try {
      console.log('Auto-sync:', JSON.stringify(await syncAll(db, plaid, config.encryptionKey)));
      await afterSync({ db, config, notifier });
    } catch (err) {
      console.error('Auto-sync failed:', describePlaidError(err));
    }
  }, config.autoSyncHours * 60 * 60 * 1000).unref();
}

// Every 10 minutes: record today's net worth and send the Sunday digest when it's due.
const tick = () => scheduledTick({ db, config, notifier }).catch((err) => console.error('Scheduled job failed:', err.message));
tick();
setInterval(tick, 10 * 60 * 1000).unref();
