# Budgeting app

A personal budgeting app. It links your bank, card and brokerage (Robinhood)
accounts through Plaid, sorts transactions into categories, and at the end of
each month suggests where your leftover money should go. It runs as a web app
you add to your iPhone home screen, so no Mac or App Store account is needed.

```
server/   Node server: Plaid, SQLite database, budget logic, serves the app
web/      React app (Vite), installable to the home screen
```

## What it does

- **Accounts**: link banks and cards (transactions and balances) and brokerages like
  Robinhood (holdings and balances). New transactions sync every 6 hours, or tap Sync.
- **Categories**: each transaction gets a budget category from Plaid's own
  categories. Your rules win over Plaid ("anything from King Soopers is Groceries"),
  and a category you pick by hand always wins. Picking one with
  "Always put it here" creates the rule for you.
- **Budget**: a monthly budget per category with how much is spent and left.
- **Month end**: works out income minus spending and suggests, in order:
  1. raising next month's budget for categories you overspent in 2 of the last 3 months,
  2. building your emergency fund (3 months of spending by default),
  3. staying on pace for goals with a date,
  4. splitting the rest between investing and savings.
  You can edit or untick any line, then tap "Use this plan". Goals get credited and
  raised budgets apply next month. **It never moves money.** You do that in your bank or Robinhood.

## Try it on your computer (no Plaid account needed)

Needs Node.js 22.13+.

```sh
cd server && npm install && cp .env.example .env
npm run gen-key            # paste into ENCRYPTION_KEY in .env; also set APP_PASSCODE
# PLAID_CLIENT_ID / PLAID_SECRET can be any text for the demo
npm run demo               # fills in 3 months of made-up data
cd ../web && npm install && npm run build
cd ../server && npm start  # open http://localhost:8787 and enter your passcode
```

Remove the demo data later with `npm run demo -- --clear`.

## Connect real accounts

1. Create a free account at https://dashboard.plaid.com/signup and copy your
   **sandbox** client ID and secret into `server/.env`. With `PLAID_ENV=sandbox`,
   "Link a bank" opens Plaid with fake banks (username `user_good`, password `pass_good`).
2. To use your real accounts, request production access in the Plaid dashboard
   (free for a limited number of accounts for personal use; check the dashboard
   for current terms), then set `PLAID_ENV=production` and the production secret.
3. Banks that sign you in on their own site (Chase, Capital One and others) need
   `PLAID_REDIRECT_URI` set to your app's address, e.g. `https://your-app.fly.dev/`,
   and the same address added in the Plaid dashboard under Allowed redirect URIs.

## Put it on your phone

The server has to be reachable from your phone over HTTPS. The included
`Dockerfile` and `fly.toml` deploy it to Fly.io (a few dollars a month for one
small machine plus a 1 GB volume; check fly.io pricing):

```sh
fly launch --no-deploy --copy-config   # pick a unique app name
fly volumes create budget_data --size 1
fly secrets set PLAID_CLIENT_ID=... PLAID_SECRET=... APP_PASSCODE=... ENCRYPTION_KEY=...
fly deploy
```

Then on your iPhone open the app's address in Safari, tap Share, then
**Add to Home Screen**. It opens full screen with its own icon.

Keep `ENCRYPTION_KEY` safe: without it the saved Plaid connections can't be read
and you'd have to link your accounts again.

## Development

```sh
cd server && npm run dev        # API on :8787
cd web && npm run dev           # app on :5173, calls the API through a proxy
cd server && npm test           # 11 tests, no network or keys needed
```
