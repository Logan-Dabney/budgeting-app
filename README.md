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
  Anything you can't link (cash, a car or home, crypto, a personal loan) you can add yourself
  under "Added by you" and update the balance when it changes. These count toward net worth,
  and loans or cards you add go into the debt planner. Tap any card or loan to enter its
  interest rate and minimum payment.
- **Categories**: each transaction gets a budget category from Plaid's own
  categories. Your rules win over Plaid ("anything from King Soopers is Groceries"),
  and a category you pick by hand always wins. Picking one with
  "Always put it here" creates the rule for you.
- **Auto-rules** (Settings): see every rule and how many transactions it sorts, edit or delete
  it, or add one by hand with a live preview of what it would catch. Rules apply to new
  transactions as they sync and to past ones (except ones you picked by hand). When you move the
  same merchant to the same category by hand twice, the app suggests a rule for it.
- **Budget**: a monthly budget per category with how much is spent and left.
- **Month end**: works out income minus spending and suggests, in order:
  1. raising next month's budget for categories you overspent in 2 of the last 3 months,
  2. building your emergency fund (3 months of spending by default),
  3. the extra mortgage payments your mortgage payoff plan calls for that month, then paying extra on your debt with an interest rate of 5% or more, aimed at the debt your payoff plan targets first,
  4. staying on pace for goals with a date,
  5. splitting the rest between investing and savings.
  You can edit or untick any line, then tap "Use this plan". Goals get credited and
  raised budgets apply next month. **It never moves money.** You do that in your bank or Robinhood.
- **Insights**:
  - *This week*: what you spent (bills listed separately), compared with a typical week, plus anything unusual.
  - *Cash until payday*: your checking balance projected to the next paycheck, from upcoming bills and your usual daily spending.
  - *Bills and subscriptions*: found automatically from charges that repeat on a schedule, with the next date and a flag when a price goes up.
  - *Bills* (calendar): every bill and paycheck on a month calendar, paid ones greyed out, with your
    checking balance projected for each day ahead (up to 3 months out). Days where it would drop under
    your low-balance amount ($100 by default, in Settings) are tinted red, and you get a notification
    about two weeks ahead saying which bill causes it and how much to move into checking.
  - *Savings goals*: progress, and how much a month each needs to hit its date. Month end feeds them.
  - *Net worth*: bank, brokerage and card balances over time (one point per day).
  - *Trends*: spending by category month over month, with callouts like "92% more on Dining Out
    than in October", and this month so far vs the same point last month.
  - *Debt*: a payoff plan for your cards and loans. Avalanche (highest interest first, least
    interest overall) or snowball (smallest balance first). Set an extra amount per month and see
    your debt-free date, total interest, the payoff order, and how it compares with paying only minimums.
    Your home shows here too: its value, what you owe on it, and your equity.
  - *Mortgage payoff planner* (Debt tab, under your mortgage): your payoff date and interest left on
    schedule, and what extra payments change: an amount every month, one a year (pick the month), and
    one-time lump sums. Numbers update as you type; "Save my plan" makes month end suggest each extra
    payment when it comes due. Escrow is left out, so only principal and interest count. It also shows
    what half your usual month-end leftover would do if it went to the mortgage too.
  - *Home value*: add your home under Accounts (Add > Home or property) with its address. With a free
    [RentCast](https://app.rentcast.io/app/api) API key in `RENTCAST_API_KEY`, the server gets a new value
    estimate about once a month (1 of the free plan's 50 requests) and counts it in net worth. Zillow and
    Redfin have no public API, so RentCast is the source. Without a key, or with automatic updates off,
    you type the value in (from an appraisal, say). Only the address is sent to RentCast.
    The server never makes more than 2 RentCast requests a calendar month (failed ones count too), so
    you stay inside the free plan. `RENTCAST_MONTHLY_LIMIT` changes it (at most 50). Once the month's
    lookups are used up, the home keeps its last value until the 1st; account syncing isn't affected.
    If the estimate looks off, add the home's bedrooms, bathrooms and square feet: they're sent with each
    lookup in place of RentCast's public records, and the Debt tab shows what RentCast based its estimate on.
  - *Taxes*: a year-round tracker for tax time (not tax advice). It spots donations, medical and
    dental bills, HSA contributions, property tax and state, local and federal tax payments in your
    transactions (pharmacy runs and vet bills are left out). Change or add a tag from any transaction
    in Activity. Mortgage interest comes from your lender through Plaid, or is estimated from each
    payment for a mortgage you added; type in the number from your 1098 to replace it. From taxable
    brokerage accounts (IRAs, 401(k)s and HSAs are left out) it adds up dividends, interest and an
    estimate of gains on what you sold (oldest shares first, long vs short term). It compares
    itemizing with the standard deduction for your filing status (2025 and 2026 IRS amounts), and
    "Export CSV" makes a file for your tax preparer.
  - *Ask*: questions in plain English ("how much did I spend at Amazon this year?"). Claude looks up
    the answer in your data with read-only tools. Needs `ANTHROPIC_API_KEY` in `server/.env`
    (from console.anthropic.com); without it the tab says how to turn it on. Your question and the
    data Claude looks up are sent to Anthropic's API to answer it, and each question costs a little API usage.
- **Receipt photos**: open a transaction in Activity and tap "Take photo" or "Choose photo". The
  phone shrinks each photo (about 200-500 KB) before uploading it. Photos are kept in the database,
  so they're in the Docker volume and in every backup, and the server only shows them to the
  unlocked app. A 📎 in Activity marks transactions that have one. When a pending charge posts,
  its photos move to the posted transaction.
- **Alerts and notifications**: when a category passes 90% of its budget, a charge over $200 posts,
  or a bill goes up, plus a summary every Sunday at 6 PM. They appear under the bell, and as phone
  notifications once you turn them on in Settings. On iPhone this needs iOS 16.4+ and the app added
  to your Home Screen.

## Try it on your computer (no Plaid account needed)

Needs Node.js 22.13+.

```sh
cd server && npm install && cp .env.example .env
npm run gen-key            # paste into ENCRYPTION_KEY in .env; also set APP_PASSCODE
# PLAID_CLIENT_ID / PLAID_SECRET can be any text for the demo
npm run demo               # fills in 6 months of made-up data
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
   `PLAID_REDIRECT_URI` set to your app's address, e.g. `https://nas.your-tailnet.ts.net/`,
   and the same address added in the Plaid dashboard under Allowed redirect URIs.

## Run it in Docker on your Windows server

`compose.yaml` runs the server and the app as one container. The database lives
in a Docker volume called `budget-data`, so it survives rebuilds and updates.
Secrets stay in `server\.env` on the server; they are never baked into the image.
The volume is stored inside Docker Desktop's disk image, normally on `C:`, so turn on
BitLocker for that drive. Run these in PowerShell on the server.

1. Install Docker Desktop (it sets up WSL 2 and asks for a restart), Git and Tailscale:
   ```powershell
   winget install Docker.DockerDesktop Git.Git Tailscale.Tailscale
   ```
   Open Docker Desktop once, then in **Settings > General** turn on
   **Start Docker Desktop when you sign in to your computer**. Sign in to Tailscale
   from its tray icon.
2. Get the code:
   ```powershell
   git clone https://github.com/Logan-Dabney/budgeting-app C:\repos\budgeting-app
   cd C:\repos\budgeting-app
   ```
3. Create `server\.env`. **If you already have one, skip this step**: copying the
   example over it would wipe your `ENCRYPTION_KEY`. Docker makes the key, so Node
   isn't needed on the server:
   ```powershell
   if (Test-Path server\.env) { "server\.env already exists, keep it" } else { Copy-Item server\.env.example server\.env }
   docker run --rm node:22-slim node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   notepad server\.env
   ```
   Paste the printed key after `ENCRYPTION_KEY=`, set a long `APP_PASSCODE` (at least 12 characters; running that command again
   prints a good one), add your
   Plaid client ID and secret, and save. `HOST`, `PORT` and `DATABASE_PATH` in this
   file are ignored inside the container; `compose.yaml` sets them.
4. Build and start it. **If the app already runs on this computer without Docker**,
   do [Switching from the old setup](#switching-from-the-old-setup) first.
   ```powershell
   docker compose up -d --build
   ```
   `docker compose ps` should show it `Up` and, after a minute, `(healthy)`.
   It restarts by itself if it crashes and whenever Docker Desktop starts.
5. Check it. This should print `200`:
   ```powershell
   (Invoke-WebRequest http://localhost:8787 -UseBasicParsing).StatusCode
   ```
6. Give it an HTTPS address for your phone. The container only listens on this
   computer (`127.0.0.1:8787`); Tailscale forwards to it:
   ```powershell
   tailscale serve --bg 8787
   tailscale serve status    # shows the address, e.g. https://nas.your-tailnet.ts.net
   ```
   If it asks you to enable HTTPS certificates, follow the link and run it again.
   If something else on the server already uses port 443 (for example Nginx Proxy
   Manager) and that page opens instead, serve the app on its own port and add
   `:8443` to the address:
   ```powershell
   tailscale serve reset; tailscale serve --bg --https=8443 8787
   ```
   Install Tailscale on your iPhone with the same account, open that address in
   Safari, and add it to your Home Screen (see below).

**If it isn't working:** `docker compose ps` shows whether it's running, and
`docker compose logs budget` shows why it stopped, for example a missing `.env` value.

**After a reboot:** Docker Desktop starts when you sign in to Windows, and the
container starts with it. If nobody signs in, it won't start. To have the server
come back on its own after a power cut or Windows update, set Windows to sign in
automatically (for example with Microsoft's free
[Autologon](https://learn.microsoft.com/sysinternals/downloads/autologon) tool)
and lock the screen.

**Everyday commands** (from `C:\repos\budgeting-app`):

```powershell
docker compose logs -f budget                 # see what it's doing (Ctrl+C to stop watching)
docker compose up -d                          # after changing server\.env (picks up the change)
git pull; docker compose up -d --build        # update to a new version
docker compose exec budget npm run demo       # try it with made-up data
docker compose down                           # stop it (the data stays in the volume)
```

### Automatic backups

Every night (3 AM by default, in your `TIMEZONE`) the app saves an encrypted copy
of the database, receipt photos included, to a folder you pick. Point it at a
folder that leaves the server: your OneDrive folder (it uploads each night's file)
or another physical drive. It keeps the newest backup from each of the last 14
days that have one and from each of the last 12 months, and deletes older ones.
A stretch of failed nights never eats into the backups you already have.

Settings > **Backups** shows when the last one ran and has a **Back up now**
button. If no backup works for 36 hours, you get an alert (and a phone
notification, if those are on).

**What's not in a backup: `server\.env`.** It holds `ENCRYPTION_KEY` (without it,
every linked bank has to be linked again, and Plaid's Trial plan doesn't give
those connections back) and `BACKUP_PASSPHRASE` (without it, the backups can't be
opened). Keep both in your password manager now, not just on the server.

Turn it on, in PowerShell from `C:\repos\budgeting-app`:

1. Make the backup folder. For OneDrive, OneDrive must be signed in on the server
   as the Windows user that runs Docker Desktop:
   ```powershell
   New-Item -ItemType Directory -Force "$env:USERPROFILE\OneDrive\Budget backups"
   ```
   For another drive, use its path instead, e.g. `D:\Budget backups`. A network
   share (`\\nas\...`) doesn't work directly with Docker Desktop; use OneDrive or
   a local drive.
2. Tell Docker about it. This adds one line to a **new** `.env` file next to
   `compose.yaml` (not `server\.env`); it never changes `server\.env`:
   ```powershell
   Add-Content -Encoding ascii .env "BACKUP_HOST_DIR=$env:USERPROFILE\OneDrive\Budget backups"
   ```
   Without this line, backups go to `C:\repos\budgeting-app\backups`, which is on
   the same server and the app can't tell the difference.
3. Choose a passphrase (at least 12 characters; let your password manager
   generate one and save it there). Open `server\.env` with `notepad server\.env`,
   add a line at the end and save:
   ```
   BACKUP_PASSPHRASE=your-long-passphrase
   ```
   Optional lines: `BACKUP_HOUR=3`, `BACKUP_KEEP_DAILY=14`, `BACKUP_KEEP_MONTHLY=12`.
4. Restart it and make the first backup:
   ```powershell
   docker compose up -d
   ```
   Then tap **Back up now** in Settings > Backups. A file named like
   `budget-2026-12-04-0300.db.gz.enc` should appear in the folder.

**Restore from a backup.** Use the same `BACKUP_PASSPHRASE` the backup was made
with (it's read from `server\.env`) and, for your linked banks to keep working,
the same `ENCRYPTION_KEY`. Pick the file in your backup folder, then:

```powershell
docker compose run --rm --no-deps -v "${PWD}\restore:/restore" budget node scripts/restore-backup.js /backups/budget-2026-12-04-0300.db.gz.enc /restore/budget.db
```

That writes `restore\budget.db`. Put it in place with the commands below (they use
`server\data`; change that to `restore`), then delete the `restore` folder: it's
not encrypted.

**A one-off unencrypted copy** (for example before a big change). This is safe
while it's running and writes to `C:\repos\budgeting-app\backups`:

```powershell
docker compose run --rm --no-deps -v "${PWD}\backups:/copies" budget node scripts/backup.js /copies/budget-$(Get-Date -Format yyyy-MM-dd).db
```

**Put a database in place**: a restored backup, or one from running without
Docker (for example `server\data\budget.db`). Use the same `ENCRYPTION_KEY` that
database was made with:

```powershell
docker compose stop
docker compose run --rm --no-deps -v "${PWD}\server\data:/restore" budget sh -c "rm -f /data/budget.db-wal /data/budget.db-shm && cp /restore/budget.db /data/ && if [ -f /restore/budget.db-wal ]; then cp /restore/budget.db-wal /data/; fi"
docker compose start
```

### Switching from the old setup

If you ran the app before with `npm start` or `node src\index.js` (by hand, as a
scheduled task, or with pm2), stop it for good before starting the container.
Both use port 8787, and both writing the same database would corrupt it. Your
accounts, transactions and settings come with you. Run these in PowerShell
**as administrator** from `C:\repos\budgeting-app`.

1. Stop the old server. Close any PowerShell or terminal window running it
   (or press Ctrl+C in it). Then turn off the ways it could start again; each
   line is harmless if you never set that up:
   ```powershell
   Get-ScheduledTask | Where-Object TaskName -like "*Budget*" | ForEach-Object { Stop-ScheduledTask $_.TaskName; Disable-ScheduledTask $_.TaskName }
   ```
   If you used pm2, run `pm2 list`, then `pm2 delete <name>` and `pm2 save` for the
   budget app. Also remove any shortcut to it from your Startup folder (`Win+R`,
   type `shell:startup`, Enter).
2. Check nothing is left on port 8787. No output means it's free; otherwise this
   stops whatever is still there:
   ```powershell
   Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Get-Process -Id $_.OwningProcess } | Stop-Process -Force -PassThru
   ```
3. Make a safety copy of the old data, then get the new code. `git stash` sets
   aside local changes to built files so the pull goes through:
   ```powershell
   Copy-Item server\data "server\data-before-docker-$(Get-Date -Format yyyy-MM-dd)" -Recurse
   Copy-Item server\.env "server\env-before-docker-$(Get-Date -Format yyyy-MM-dd).txt"
   git stash; git pull
   ```
4. Keep your existing `server\.env` (don't do step 3 above). It must have the same
   `ENCRYPTION_KEY`, or your linked accounts can't be read. `APP_PASSCODE` now needs
   at least 12 characters. This prints `44` if the key is there, without showing it:
   ```powershell
   $m = Select-String -Path server\.env -Pattern '^\s*ENCRYPTION_KEY\s*=\s*"?([^"\s]*)'; if ($m) { $m.Matches[0].Groups[1].Value.Length } else { 0 }
   ```
5. Create the container without starting it, move the old database in, then start it:
   ```powershell
   docker compose up --no-start --build
   docker compose run --rm --no-deps -v "${PWD}\server\data:/restore" budget sh -c "rm -f /data/budget.db-wal /data/budget.db-shm && cp /restore/budget.db /data/ && if [ -f /restore/budget.db-wal ]; then cp /restore/budget.db-wal /data/; fi"
   docker compose up -d
   ```
6. Open the app on your phone. Your accounts and transactions should all be there.
   `tailscale serve` already points at port 8787, so the address doesn't change.
   Once you're happy, you can delete `server\data-before-docker-...`, but keep a backup somewhere.

**`docker compose down -v` deletes the database volume.** Leave off `-v` unless you
mean it and have a backup.

## Put it on your phone

The server has to be reachable from your phone over HTTPS. On your own server,
use Docker and Tailscale as above. Or the included `Dockerfile` and `fly.toml`
deploy it to Fly.io (a few dollars a month for one
small machine plus a 1 GB volume; check fly.io pricing):

```sh
fly launch --no-deploy --copy-config   # pick a unique app name
fly volumes create budget_data --size 1
fly secrets set PLAID_CLIENT_ID=... PLAID_SECRET=... APP_PASSCODE=... ENCRYPTION_KEY=...
fly deploy
```

### Add it to your Home Screen

On your iPhone open the app's address in Safari, enter your passcode, tap Share,
then **Add to Home Screen**. It opens full screen with its own icon. Turn on
notifications from the app's Settings. Tailscale must be connected on the phone
whenever you use the app.

Keep `ENCRYPTION_KEY` safe (a password manager is a good place): without it the saved
Plaid connections can't be read.

**If the key is lost.** The app keeps running, and your transactions, budgets, rules
and goals are safe. Each linked bank shows "Can't read this connection" and is skipped
when syncing. Don't rush to re-link: on Plaid's Trial plan every link uses one of your
10 connections, and removing one doesn't give it back. Instead:

1. Look for the old key (password manager, Notepad's saved tabs, editor history,
   Windows Previous Versions) and put it back in `server\.env`.
2. Or get your access tokens from Plaid support and re-save them under the new key:
   ```powershell
   docker compose run --rm --no-deps budget node scripts/restore-tokens.js access-production-... access-production-...
   docker compose restart budget
   ```
3. Only as a last resort, remove the connection in Accounts and link the bank again
   (this pulls in up to 2 years of history; categories picked by hand on single
   transactions are lost). Remove first, so accounts don't show up twice.

## Security

- The server listens on `127.0.0.1` only (set `HOST` to change that). In Docker it listens inside the
  container, and `compose.yaml` publishes it on the host's `127.0.0.1` only. Reach it from your phone through
  `tailscale serve`, which adds HTTPS and keeps it inside your tailnet. Don't use Tailscale Funnel,
  which would put it on the public internet.
- `APP_PASSCODE` must be at least 12 characters. After 5 wrong passcodes the server refuses every
  request for a minute, doubling with each further miss up to an hour. Restarting the server clears it.
- Plaid access tokens are encrypted with `ENCRYPTION_KEY`. Transactions and balances in the SQLite
  database are not, so turn on BitLocker (or similar) for the drive that holds `server/data`
  (or Docker Desktop's disk image, normally on `C:`), and
  keep backups of the database apart from `server/.env`. The automatic backups are encrypted with
  `BACKUP_PASSPHRASE` (AES-256-GCM, key from scrypt) before they leave the container.
- The app only asks Plaid for read-only products (transactions and investments). It can't move money.
- If you lose your phone, change `APP_PASSCODE` and restart the server; the phone's saved passcode stops working.

## Development

```sh
cd server && npm run dev        # API on :8787
cd web && npm run dev           # app on :5173, calls the API through a proxy
cd server && npm test           # no network or keys needed
```
