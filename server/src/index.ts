import { loadConfig } from './config/config.ts';
import { openDatabase, dataFor } from './db/index.ts';
import { createPlaidClient, describePlaidError } from './clients/plaid.ts';
import { createApp } from './app.ts';
import { syncAll } from './domains/accounts/sync.ts';
import { setupWebPush } from './domains/alerts/push.ts';
import { createNotifier } from './domains/alerts/alerts.ts';
import { afterSync, scheduledTick } from './jobs/scheduler.ts';
import Anthropic from '@anthropic-ai/sdk';
import { createAsk, DEFAULT_MODEL } from './domains/ask/ask.ts';
import { seedDemo } from './domains/demo/demo.ts';
import { VERSION } from './config/version.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);
if (config.demo) {
  // Demo mode: fill an empty database with made-up data on first start.
  const empty = !dataFor(db).accounts.demo.anyItem();
  if (empty) console.log(`Demo mode: added ${seedDemo(db, config)} made-up transactions.`);
  console.log(
    `Demo mode is on. Linking real accounts is off.${config.demoPasscodeHint ? ` Passcode: ${config.demoPasscodeHint}` : ''}`,
  );
}
const plaid = createPlaidClient(config);
const push = setupWebPush(db, config);
const notifier = createNotifier(db, push.sender);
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
