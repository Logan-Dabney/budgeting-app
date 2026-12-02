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
  3. paying extra on your debt with an interest rate of 5% or more, aimed at the debt your payoff plan targets first,
  4. staying on pace for goals with a date,
  5. splitting the rest between investing and savings.
  You can edit or untick any line, then tap "Use this plan". Goals get credited and
  raised budgets apply next month. **It never moves money.** You do that in your bank or Robinhood.
- **Insights**:
  - *This week*: what you spent (bills listed separately), compared with a typical week, plus anything unusual.
  - *Cash until payday*: your checking balance projected to the next paycheck, from upcoming bills and your usual daily spending.
  - *Bills and subscriptions*: found automatically from charges that repeat on a schedule, with the next date and a flag when a price goes up.
  - *Savings goals*: progress, and how much a month each needs to hit its date. Month end feeds them.
  - *Net worth*: bank, brokerage and card balances over time (one point per day).
  - *Trends*: spending by category month over month, with callouts like "92% more on Dining Out
    than in October", and this month so far vs the same point last month.
  - *Debt*: a payoff plan for your cards and loans. Avalanche (highest interest first, least
    interest overall) or snowball (smallest balance first). Set an extra amount per month and see
    your debt-free date, total interest, the payoff order, and how it compares with paying only minimums.
  - *Ask*: questions in plain English ("how much did I spend at Amazon this year?"). Claude looks up
    the answer in your data with read-only tools. Needs `ANTHROPIC_API_KEY` in `server/.env`
    (from console.anthropic.com); without it the tab says how to turn it on. Your question and the
    data Claude looks up are sent to Anthropic's API to answer it, and each question costs a little API usage.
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
   `PLAID_REDIRECT_URI` set to your app's address, e.g. `https://nas.your-tailnet.ts.net/`
   or `https://your-app.fly.dev/`,
   and the same address added in the Plaid dashboard under Allowed redirect URIs.

## Put it on your phone

The server has to be reachable from your phone over HTTPS, which iPhone needs to
install the app and send notifications. Run it on an always-on Windows machine
(free, private) or on Fly.io (hosted, a few dollars a month).

### On your own Windows machine, with Tailscale

[Tailscale](https://tailscale.com) (free for personal use) connects your phone to
the machine privately and gives the app a real HTTPS address. Only your own devices
can reach it. Run these in PowerShell **as administrator** on that machine.

1. Install Node.js, Git and Tailscale, then open a new PowerShell window and sign
   in to Tailscale from its tray icon:
   ```powershell
   winget install OpenJS.NodeJS.LTS Git.Git Tailscale.Tailscale
   ```
2. Get the code and build it:
   ```powershell
   git clone https://github.com/Logan-Dabney/budgeting-app C:\repos\budgeting-app
   cd C:\repos\budgeting-app\server; npm ci; cd ..\web; npm ci; npm run build
   ```
3. Create `server\.env`. Don't copy it through git. Making a new one is fine
   as long as no real accounts are linked yet:
   ```powershell
   cd C:\repos\budgeting-app\server; Copy-Item .env.example .env; npm run gen-key; notepad .env
   ```
   Paste the printed key after `ENCRYPTION_KEY=`, set a long `APP_PASSCODE`, add
   your Plaid client ID and secret, and save.
4. Start it at every boot, even when nobody is signed in:
   ```powershell
   $a = New-ScheduledTaskAction -Execute "C:\Program Files\nodejs\node.exe" -Argument "src\index.js" -WorkingDirectory "C:\repos\budgeting-app\server"
   $s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
   Register-ScheduledTask -TaskName "Budget server" -Action $a -Trigger (New-ScheduledTaskTrigger -AtStartup) -Settings $s -User SYSTEM -RunLevel Highest
   Start-ScheduledTask "Budget server"
   ```
5. Check it's running. This should print `200`:
   ```powershell
   (Invoke-WebRequest http://localhost:8787 -UseBasicParsing).StatusCode
   ```
6. Give it an HTTPS address. If it asks you to enable HTTPS certificates, follow
   the link and run it again. `tailscale serve status` shows the address, e.g.
   `https://nas.your-tailnet.ts.net`:
   ```powershell
   tailscale serve --bg 8787
   ```
   If something else on the machine already uses port 443 (for example Nginx
   Proxy Manager) and that page opens instead, serve the app on its own port and
   add `:8443` to the address:
   ```powershell
   tailscale serve reset; tailscale serve --bg --https=8443 8787
   ```
7. On your iPhone, install the Tailscale app and sign in with the same account.
   Tailscale must be connected whenever you use the budget app.

**Restart after changing `.env`** (the server reads it only at start):

```powershell
Stop-ScheduledTask "Budget server"; Start-Sleep 2; Start-ScheduledTask "Budget server"
```

**If it isn't working:** if the `200` check says "Unable to connect", the server
isn't running. Run it by hand to see the error, e.g. a missing `.env` value:

```powershell
cd C:\repos\budgeting-app\server; node src\index.js
```

**Update to a new version:**

```powershell
cd C:\repos\budgeting-app; git pull; cd server; npm ci; cd ..\web; npm ci; npm run build
```

Then restart it as above.

### On Fly.io

The included `Dockerfile` and `fly.toml` deploy it to Fly.io (a few dollars a
month for one small machine plus a 1 GB volume; check fly.io pricing):

```sh
fly launch --no-deploy --copy-config   # pick a unique app name
fly volumes create budget_data --size 1
fly secrets set PLAID_CLIENT_ID=... PLAID_SECRET=... APP_PASSCODE=... ENCRYPTION_KEY=...
fly deploy
```

### Add it to your Home Screen

On your iPhone open the app's address in Safari, enter your passcode, tap Share,
then **Add to Home Screen**. It opens full screen with its own icon. Turn on
notifications from the app's Settings.

Keep `ENCRYPTION_KEY` safe: without it the saved Plaid connections can't be read
and you'd have to link your accounts again.

## Development

```sh
cd server && npm run dev        # API on :8787
cd web && npm run dev           # app on :5173, calls the API through a proxy
cd server && npm test           # 28 tests, no network or keys needed
```
