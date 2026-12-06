import { loadConfig } from './config/config.ts';
import { openDatabase, dataFor } from './db/index.ts';
import { createPlaidClient, offlinePlaidClient, describePlaidError } from './clients/plaid/plaid-client.ts';
import { createPushClient, checkVapidKeys } from './clients/web-push/push-client.ts';
import { createApp } from './app.ts';
import { syncAll } from './domains/accounts/sync.ts';
import { setupWebPush } from './domains/alerts/push.ts';
import { createNotifier } from './domains/alerts/alerts.ts';
import { afterSync, scheduledTick } from './jobs/scheduler.ts';
import { createAnthropicClient } from './clients/anthropic/claude-client.ts';
import { createRentCastClient } from './clients/rentcast/rentcast-client.ts';
import { createAsk } from './domains/ask/ask.ts';
import { seedDemo } from './domains/demo/demo.ts';
import { VERSION } from './config/version.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);
const data = dataFor(db);
if (config.demo) {
  // Demo mode: fill an empty database with made-up data on first start.
  const empty = !data.accounts.demo.anyItem();
  if (empty) console.log(`Demo mode: added ${seedDemo(data, config)} made-up transactions.`);
  console.log(
    `Demo mode is on. Linking real accounts is off.${config.demoPasscodeHint ? ` Passcode: ${config.demoPasscodeHint}` : ''}`,
  );
}
// The outside services, built from the settings and handed to the parts that use them.
// Demo mode without Plaid keys gets a Plaid client that never calls Plaid: with
// the stand-in keys (config.ts) every call there could only fail.
const plaid =
  config.demo && config.plaidClientId === 'demo'
    ? offlinePlaidClient('Plaid is off in demo mode.')
    : createPlaidClient(config);
const push = setupWebPush(data, config);
checkVapidKeys(push.keys);
const notifier = createNotifier(data, createPushClient(), push.keys);
// Ask and home values are off without their API keys.
const ask = config.anthropicApiKey
  ? createAsk({ client: createAnthropicClient({ apiKey: config.anthropicApiKey, model: config.anthropicModel }) })
  : null;
const rentcast = config.rentcastApiKey ? createRentCastClient({ apiKey: config.rentcastApiKey }) : null;
const app = createApp({
  db,
  plaid: { link: plaid.link, sync: plaid.sync },
  rentcast,
  config,
  notifier,
  pushPublicKey: push.publicKey,
  ask,
});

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
          JSON.stringify(await syncAll(data, plaid.sync, config.encryptionKey, { timezone: config.timezone })),
        );
        await afterSync({ data, config, notifier });
      } catch (err) {
        console.error('Auto-sync failed:', describePlaidError(err));
      }
    },
    config.autoSyncHours * 60 * 60 * 1000,
  ).unref();
}

// Every 10 minutes: record today's net worth and send the Sunday digest when it's due.
const tick = () =>
  scheduledTick({ data, config, notifier, rentcast }).catch((err) =>
    console.error('Scheduled job failed:', err.message),
  );
tick();
setInterval(tick, 10 * 60 * 1000).unref();
