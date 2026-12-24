# Configuration reference

The keys and settings marked **App** below can also be changed in the app, in Settings >
**Keys and services**, without a restart. A value saved there is used instead of the one here;
"Remove what's saved here" goes back to this one. Keys, the backup passphrase, how many backups to
keep, everything for Plaid, the Claude model and the spending limits ask for your passcode, once
for 10 minutes. Saved keys are encrypted with `ENCRYPTION_KEY`. If that changes, the saved ones
can't be read: what they were for turns off, and an alert asks you to enter them again.

All settings are environment variables. With Docker they go in the `.env` file your
`compose.yaml` reads (`server/.env` when installed from source). Without Docker, the
server reads `server/.env`. After changing one, run `docker compose up -d`.

`server/.env.example` has every setting with a short comment.

## Required

| Setting | What it is |
| --- | --- |
| `APP_PASSCODE` | What you type to unlock the app. At least 12 characters. After 5 wrong tries the server refuses your passcode for a minute, doubling up to an hour. Changing it signs out every device that used it; Face ID keys and people you added are not affected. Scripts can call the API with `Authorization: Passcode <passcode>`. |
| `ENCRYPTION_KEY` | 32 random bytes, base64. Encrypts Plaid access tokens. Keep it in a password manager: losing it means linking every bank again, and setting a new passcode for everyone in Settings > People. |

In demo mode none of these are needed.

## Plaid and accounts

| Setting | Default | What it does |
| --- | --- | --- |
| `PLAID_CLIENT_ID` | | From the Plaid dashboard, Developers > Keys. See [plaid.md](plaid.md). Without the client id and secret the app runs with linking and syncing off. **App.** |
| `PLAID_SECRET` | | The sandbox or production secret matching `PLAID_ENV`. **App.** |
| `PLAID_ENV` | `sandbox` | `sandbox` (fake banks) or `production` (your real accounts). **App.** |
| `PLAID_REDIRECT_URI` | | Your app's HTTPS address, for banks that sign in on their own site (OAuth). Also add it in the Plaid dashboard. **App.** |
| `AUTO_SYNC_HOURS` | `6` | How often to pull new transactions, in hours (15 minutes to 168). `0` turns automatic syncing off. **App.** |

## Server and network

| Setting | Default | What it does |
| --- | --- | --- |
| `TIMEZONE` | `America/Denver` | Your time zone ([list](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones)). Decides "today", month boundaries and when summaries and backups run. **App.** |
| `HOST` | `127.0.0.1` | Address to listen on. Docker sets `0.0.0.0` inside the container and publishes it on the host's `127.0.0.1` only. |
| `PORT` | `8787` | Port to listen on. |
| `DATABASE_PATH` | `./data/budget.db` | The SQLite file. Docker sets `/data/budget.db` on the `budget-data` volume. The log of errors and warnings goes in a `logs` folder beside it. |
| `APP_ORIGIN` | | The address you open the app at, e.g. `https://my-server.your-tailnet.ts.net`. Pins Face ID to it. |
| `CORS_ORIGIN` | | Only for serving the web app from a different origin during development. |
| `DEMO_MODE` | off | `true` starts with made-up data and no Plaid keys. It never calls Plaid, Anthropic or RentCast, even when their keys are set. Linking is off, and the passcode is `demo-passcode` unless `APP_PASSCODE` is set. Don't use it with real data, or on the database you'll keep: its made-up accounts stay there. The [demo command](../README.md#try-it-in-one-minute) uses one of its own. |

## Backups

See [backups.md](backups.md).

| Setting | Default | What it does |
| --- | --- | --- |
| `BACKUP_PASSPHRASE` | | Turns nightly encrypted backups on. At least 12 characters. Without it backups can't be opened. **App.** |
| `BACKUP_HOST_DIR` | `./backups` | **Docker only, and read by Docker Compose**: the folder on the host that backups go to. Put it in the `.env` next to `compose.yaml`. |
| `BACKUP_DIR` | | Without Docker: the folder to write backups to. Docker sets `/backups`. |
| `BACKUP_HOUR` | `3` | Hour of the night to back up (0 to 23, in `TIMEZONE`). **App.** |
| `BACKUP_KEEP_DAILY` | `14` | Keep the newest backup from each of this many days. **App.** |
| `BACKUP_KEEP_MONTHLY` | `12` | And from each of this many months. **App.** |

## Optional features

| Setting | Default | What it does |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | | Turns on Insights > Ask, answered by Claude. Key from [console.anthropic.com](https://console.anthropic.com). Your question and the data needed to answer it are sent to Anthropic's API, and each question costs a little API usage. **App.** |
| `ANTHROPIC_MODEL` | `claude-opus-5-5` | A different Claude model for Ask. **App.** |
| `ASK_LIMIT_PER_HOUR` | `20` | Most Ask questions per hour. Each question can make up to 9 model calls. `0` = no limit. The app can set 1 to 20; more, or no limit, only here. **App.** |
| `ASK_LIMIT_PER_DAY` | `100` | Most Ask questions per day. `0` = no limit. The app can set 1 to 100. The counts start over when the server restarts. **App.** |
| `RENTCAST_API_KEY` | | Keeps your home's value current with [RentCast](https://app.rentcast.io/app/api) estimates (free plan: 50 requests a month). Only the home's address and details you enter are sent. **App.** |
| `RENTCAST_MONTHLY_LIMIT` | `2` | Hard cap on RentCast requests per calendar month, failed ones included. At most 50. **App.** |

### What Ask sends to Anthropic

With an Anthropic key set, each question goes to Anthropic's API with up to 6 earlier messages of the conversation and today's date. Claude then picks read-only lookups, and the results of each lookup are sent too:

| Lookup | What it sends |
| --- | --- |
| Overview | Every account's name, type, institution, balance and interest rate; net worth; goals (name, target, saved, date); this month's budget summary |
| Month | One month's income, spending and budget per category |
| Search transactions | Up to 200 matching transactions: date, merchant (your own name for it when you gave one), description, amount, category, account name, pending. The search also matches your notes, but notes themselves are never sent, and hidden transactions are left out |
| Spending breakdown | Spending totals by category, merchant or month for a date range |
| Trends | Monthly spending per category, recent months |
| Bills | Detected bills, subscriptions and paychecks with amounts, dates and internal account IDs |
| Cash forecast | Expected balance and bills until the next paycheck |
| Paycheck plan | For now and the next two paychecks: checking balance, paychecks and bills with names, amounts and dates, everyday spending, money set aside, what is left to use; the checking accounts' names, and what you owe on cards |
| Money you're owed | For each charge someone owes you part of (all the open ones, and the latest 50 settled): the name you typed for them, the charge's name and date, their part, what they paid back, what is still owed, and the day you stopped expecting it |
| Debt plan | Debts with balances, rates, minimums, payoff dates and internal account IDs |

Account numbers and masks (the internal IDs above are random strings, not account numbers), Plaid access tokens, your passcode, receipt photos and the home address saved for value estimates are never sent (account names are, so keep those free of anything private). Nothing is sent unless you ask a question. Anthropic's API terms apply to what is sent, see [anthropic.com/legal](https://www.anthropic.com/legal).

## Notifications

| Setting | Default | What it does |
| --- | --- | --- |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | | Web push keys. Leave empty and the server makes a pair on first start and keeps it in the database. |
| `VAPID_SUBJECT` | `mailto:budget-app@example.com` | A `mailto:` or `https:` contact sent to push services. **App.** |
