// Links a fake Plaid sandbox bank (and a fake brokerage) without the web UI,
// so the server can be tried end to end before the app exists.
// Usage: npm run sandbox-link   (server must be running, PLAID_ENV=sandbox)
import { loadConfig } from '../src/config/config.ts';
import { createPlaidClient, describePlaidError } from '../src/clients/plaid/plaid-client.ts';

const config = loadConfig();
if (config.plaidEnv !== 'sandbox') throw new Error('sandbox-link only works with PLAID_ENV=sandbox');
if (!config.plaidClientId || !config.plaidSecret) throw new Error('Put your sandbox Plaid keys in server/.env first');
const plaid = createPlaidClient(config);
const base = process.env.SERVER_URL || `http://localhost:${config.port}`;

const institutions = [
  { institution_id: 'ins_109508', name: 'First Platypus Bank', kind: 'bank', products: ['transactions'] },
  {
    institution_id: 'ins_115616',
    name: 'Sandbox Brokerage (Vanguard)',
    kind: 'investments',
    products: ['investments'],
  },
];

for (const inst of institutions) {
  let publicToken;
  try {
    // Print only Plaid's message: the raw error holds the API secret header.
    publicToken = await plaid.scripts.sandboxPublicToken(
      inst.institution_id,
      inst.products,
      // user_transactions_dynamic gives realistic, recurring sandbox spending.
      inst.kind === 'bank' ? { override_username: 'user_transactions_dynamic', override_password: 'any' } : undefined,
    );
  } catch (err) {
    console.error(inst.name, describePlaidError(err));
    process.exitCode = 1;
    continue;
  }
  const res = await fetch(`${base}/api/link/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Passcode ${config.appPasscode}` },
    body: JSON.stringify({
      public_token: publicToken,
      kind: inst.kind,
      institution: { institution_id: inst.institution_id, name: inst.name },
    }),
  });
  console.log(inst.name, res.status, await res.text());
}
