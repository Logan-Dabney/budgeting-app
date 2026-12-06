// Links a fake Plaid sandbox bank (and a fake brokerage) without the web UI,
// so the server can be tried end to end before the app exists.
// Usage: npm run sandbox-link   (server must be running, PLAID_ENV=sandbox)
import { loadConfig } from '../src/config/config.ts';
import { createPlaidClient, describePlaidError } from '../src/clients/plaid.ts';

const config = loadConfig();
if (config.plaidEnv !== 'sandbox') throw new Error('sandbox-link only works with PLAID_ENV=sandbox');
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
  let data;
  try {
    // Print only Plaid's message: the raw error holds the API secret header.
    ({ data } = await plaid.sandboxPublicTokenCreate({
      institution_id: inst.institution_id,
      initial_products: inst.products,
      // user_transactions_dynamic gives realistic, recurring sandbox spending.
      ...(inst.kind === 'bank'
        ? { options: { override_username: 'user_transactions_dynamic', override_password: 'any' } }
        : {}),
    }));
  } catch (err) {
    console.error(inst.name, describePlaidError(err));
    process.exitCode = 1;
    continue;
  }
  const res = await fetch(`${base}/api/link/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Passcode ${config.appPasscode}` },
    body: JSON.stringify({
      public_token: data.public_token,
      kind: inst.kind,
      institution: { institution_id: inst.institution_id, name: inst.name },
    }),
  });
  console.log(inst.name, res.status, await res.text());
}
