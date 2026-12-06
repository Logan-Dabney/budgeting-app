import { loadConfig } from './config.js';
import { openDatabase } from './db/index.ts';
import { createPlaidClient, describePlaidError } from './plaid.js';
import { createApp } from './app.js';
import { syncAll } from './sync.js';
import { setupWebPush } from './push.js';
import { createNotifier } from './alerts.js';
import { afterSync, scheduledTick } from './jobs.js';
import Anthropic from '@anthropic-ai/sdk';
import { createAsk, DEFAULT_MODEL } from './ask.js';
import { seedDemo } from './demo.js';
import { VERSION } from './version.js';

const config = loadConfig();
const db = openDatabase(config.databasePath);
if (config.demo) {
  // Demo mode: fill an empty database with made-up data on first start.
  const empty = !db.prepare('SELECT 1 FROM items LIMIT 1').get();
  if (empty) console.log(`Demo mode: added ${seedDemo(db, config)} made-up transactions.`);
  console.log(
    `Demo mode is on. Linking real accounts is off.${config.demoPasscodeHint ? ` Passcode: ${config.demoPasscodeHint}` : ''}`,
  );
}
const plaid = createPlaidClient(config);
const push = setupWebPush(db, config);
const notifier = createNotifier(db, push.webpush);
const ask = config.anthropicApiKey
  ? createAsk({
      client: new Anthropic({ apiKey: config.anthropicApiKey }),
      model: config.anthropicModel || DEFAULT_MODEL,
    })
  : null;
const app = createApp({ db, plaid, config, notifier, pushPublicKey: push.publicKey, ask });

app.listen(config.port, config.host, () => {
  console.log(
    `Budget server ${VERSION} listening on http://${config.host}:${config.port} (${config.demo ? 'demo mode' : `Plaid ${config.plaidEnv}`})`,
  );
});

if (config.autoSyncHours > 0) {
  setInterval(
    async () => {
      try {
        console.log(
          'Auto-sync:',
          JSON.stringify(await syncAll(db, plaid, config.encryptionKey, { timezone: config.timezone })),
        );
        await afterSync({ db, config, notifier });
      } catch (err) {
        console.error('Auto-sync failed:', describePlaidError(err));
      }
    },
    config.autoSyncHours * 60 * 60 * 1000,
  ).unref();
}

// Every 10 minutes: record today's net worth and send the Sunday digest when it's due.
const tick = () =>
  scheduledTick({ db, config, notifier }).catch((err) => console.error('Scheduled job failed:', err.message));
tick();
setInterval(tick, 10 * 60 * 1000).unref();
