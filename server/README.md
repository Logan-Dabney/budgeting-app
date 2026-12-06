# Budget server

A small private server that links accounts through Plaid, keeps transactions,
balances and investment holdings in a local SQLite database, and serves them
to the web app. Plaid's secret keys and access tokens stay here, never on the phone.

## Run it

Most people run the server with Docker: see [docs/install.md](../docs/install.md). For
development, see [CONTRIBUTING.md](../CONTRIBUTING.md).

Needs Node.js 22.18 or newer (it uses the built-in `node:sqlite` and runs TypeScript files directly).

```sh
cd server
npm install
cp .env.example .env      # then fill in your Plaid keys and a passcode
npm run gen-key           # paste the output into ENCRYPTION_KEY
npm start
```

### Try it with made-up data

`DEMO_MODE=true npm start` needs no `.env` at all: it fills an empty database with six
months of made-up data. The passcode is `demo-passcode`.

### Try it with Plaid's fake banks

With `PLAID_ENV=sandbox` and the server running, in another terminal:

```sh
npm run sandbox-link      # links a fake bank and a fake brokerage
curl -H "Authorization: Bearer $APP_PASSCODE" http://localhost:8787/api/accounts
curl -H "Authorization: Bearer $APP_PASSCODE" http://localhost:8787/api/transactions
```

## API

Every route except `/api/health` needs `Authorization: Bearer <APP_PASSCODE>`.

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/health` | Liveness check, plus `version` and `demo` (no passcode needed) |
| POST | `/api/link/token` | `{ kind: "bank" \| "investments" }` → link token for Plaid Link |
| POST | `/api/link/exchange` | `{ public_token, kind, institution }` → saves the account and syncs it |
| POST | `/api/sync` | Pulls new data for every linked account |
| GET | `/api/items` | Linked institutions, last sync time and any error |
| DELETE | `/api/items/:itemId` | Unlinks an institution and deletes its data |
| GET | `/api/accounts` | Accounts with balances |
| GET | `/api/transactions?from&to&account_id&limit` | Transactions, newest first. Positive amount = money out |
| GET | `/api/holdings` | Investment holdings (Robinhood and other brokerages) |

Banks are linked with Plaid's `transactions` product; brokerages such as
Robinhood are linked with `investments`, which gives holdings and balances.

## Security notes

- Plaid access tokens are encrypted at rest with AES-256-GCM (`ENCRYPTION_KEY`).
- Errors are logged by Plaid error code only, because raw Plaid client errors include the secret header.
- Single user: one passcode protects the API. Serve it over HTTPS when hosted.

## Tests

```sh
npm test
```

The tests use a fake Plaid client, so they need no keys or network.
