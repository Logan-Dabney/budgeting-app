# Plaid: get keys and link your accounts

The app reads your accounts through [Plaid](https://plaid.com), the service most US
banks and apps use for read-only account access. You sign in to each bank inside Plaid's
own window; your bank password never reaches this app.

The setup steps at the top of Budget lead through this on a new install (Settings > **Setup steps**
opens them again). To link your real banks straight away, skip to [production](#2-move-to-production).

## 1. Try it in sandbox (optional)

1. Create a free account at https://dashboard.plaid.com/signup.
2. Under **Developers > Keys**, copy your **client ID** and **sandbox secret** into the app, in
   Settings > **Keys and services** > Bank linking, with the environment on Sandbox. (Or into
   `.env` as `PLAID_CLIENT_ID`, `PLAID_SECRET` and `PLAID_ENV=sandbox`, then
   `docker compose up -d`.)
3. Tap **Link a bank or card** in Settings > Accounts
   (the gear at the top). Pick any bank and sign in with username `user_good`, password
   `pass_good`. Fake accounts and transactions appear after a few seconds.

Sandbox is free and unlimited. Use it to check everything works before linking real
accounts.

## 2. Move to production

1. In the Plaid dashboard, request production access. Plaid's free tier for personal
   use limits how many banks ("Items") you can link, and on some plans removing a bank
   doesn't give the slot back. Check the dashboard for the current terms before you
   link, so you don't use up slots testing.
2. If you linked sandbox banks, unlink them in Settings > Accounts first; they won't sync against
   production.
3. In Settings > **Keys and services**, enter your client ID and the production secret, set the
   environment to Production, then save. (Or set them in `.env` and restart.)
4. If you set budgets from the sandbox's made-up spending, change them: they stay.

### Banks that sign in on their own site (OAuth)

Chase, Capital One, Wells Fargo and others send you to their own site to sign in. For
those, in this order:

1. Open the app at its HTTPS address (see [phone.md](phone.md)), for example
   `https://budget.your-tailnet.ts.net/`.
2. Add that address in the Plaid dashboard under **Developers > API > Allowed redirect URIs**.
3. Save it as the return address in Settings > Keys and services (`PLAID_REDIRECT_URI` in `.env`).

Plaid checks the return address on every link, so if you save one it doesn't have yet, no bank can
be linked until you add it there.

## What gets linked

From Settings > Accounts:

- **Link a bank**: checking, savings and cards (transactions and balances). Pulls up to 2
  years of history the first time.
- **Link a brokerage**: Robinhood, Fidelity, Vanguard and others (holdings, balances and
  investment activity).
- **Link a mortgage or loan lender**: balance, rate, payment, escrow and payoff date
  through Plaid Liabilities. Production may need Liabilities turned on in the dashboard.

Plaid sends about the last 30 days first and older transactions over the next minutes. The app
keeps checking until they are in; budgets from spending wait for them.

New transactions sync every 6 hours (`AUTO_SYNC_HOURS`), or tap **Sync**. Anything Plaid
can't reach (cash, a car, a lender Plaid doesn't support) can come through [SimpleFIN](simplefin.md) or be added by hand under
**Add** in Settings > Accounts.

The app only asks Plaid for read-only products. It can't move money.

## Keep your connections

Plaid access tokens are stored encrypted with `ENCRYPTION_KEY`. Keep that key in your
password manager. If it's lost, see
[troubleshooting](troubleshooting.md#linked-banks-say-cant-read-this-connection)
before linking banks again.
