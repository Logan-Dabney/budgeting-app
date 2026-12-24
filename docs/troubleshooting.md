# Troubleshooting

## The app doesn't open

1. `docker compose ps`: is it `Up`? After a minute it should say `(healthy)`.
2. `docker compose logs budget`: the last lines say why it stopped. The most common
   reasons are a missing setting (`Missing required environment variable ...`), an
   `APP_PASSCODE` under 12 characters, or an `ENCRYPTION_KEY` that isn't 32 bytes of base64.
3. On the server, http://localhost:8787 should open. If it does but your phone can't
   reach it, check that Tailscale is connected on the phone and run `tailscale serve status`
   on the server. See [phone.md](phone.md).
4. Something else on port 8787? `docker compose logs` shows `EADDRINUSE` or "address already in use".
   Stop the other program, or change the left-hand port in `compose.yaml`
   (`127.0.0.1:8788:8787`) and point `tailscale serve` at it.

## "That passcode didn't work" and then everything is refused

After 5 wrong passcodes the server refuses that person's passcode for a minute, then longer, up
to an hour. Wait, or restart it with `docker compose restart budget`.
Other people's passcodes, and phones already signed in, keep working.

With more than one person, the sign-in screen asks for a name as well. It has to be the one shown in
Settings > People. If someone you added forgot their passcode, remove them there and add them again.

## A bank shows an error or stops syncing

Banks sometimes ask you to sign in again. When one linked through Plaid does, you get an alert and
Budget says which bank it is. Tap **Sign in again** there, then on the bank's card in Settings >
Accounts. The bank stays linked: its transactions, categories and receipts stay, and the app catches
up on what it missed. Don't unlink it: that deletes its transactions.

For any other problem, open Accounts: a connection that needs attention says so. Tap **Sync** to
retry. `docker compose logs budget` shows Plaid's error code, which you can look up in [Plaid's docs](https://plaid.com/docs/errors/).

## Linked banks say "Can't read this connection"

The `ENCRYPTION_KEY` changed or was lost, so the saved Plaid connections can't be
decrypted. The app keeps running, and your transactions, budgets, rules and goals are
safe; those banks are skipped when syncing. **Don't rush to re-link**: on Plaid's free
plans every link uses one of a limited number of connections. Instead:

1. Look for the old key (password manager, old `.env` copies, editor history, file
   history) and put it back. Run `docker compose up -d`.
2. Or ask Plaid support for your access tokens and save them under the new key:
   ```sh
   docker compose run --rm --no-deps budget node scripts/restore-tokens.js access-production-... access-production-...
   docker compose restart budget
   ```
3. Only as a last resort, unlink the connection in Settings > Accounts and link the bank
   again. This pulls in up to 2 years of history; categories picked by hand on single
   transactions are lost. Unlink first, so accounts don't show up twice.

## Settings says a saved key can't be read

Keys saved in the app are encrypted with `ENCRYPTION_KEY`, so they can't be read after it changes.
What they were for is off until you enter them again in Settings > **Keys and services**, or put
the old `ENCRYPTION_KEY` back. The app doesn't go back to an older key in `.env` by itself.

## Backups say "Off" or keep failing

Settings > Backups says what's missing. Usually no passphrase is set (Settings > Keys and services), or the
backups land in the wrong folder because `BACKUP_HOST_DIR` is in `server/.env` instead
of the `.env` next to `compose.yaml`. After moving it, run
`docker compose up -d --force-recreate`. See [backups.md](backups.md).

## Notifications don't arrive on iPhone

They need iOS 16.4 or later, the app opened from its Home Screen icon (not a Safari
tab), and notifications turned on in the app's Settings and in iOS Settings for the app.

## Face ID stopped working

Face ID keys are tied to the address you opened the app at. If that changed (a new
Tailscale name, a different port), unlock with the passcode and turn Face ID on again in
Settings.

## Reading the log

- Settings > **Recent problems** in the app lists the newest errors and warnings. The two below need the
  server, and have more: where in the code each error came from, and what went right.
- `docker compose logs budget` shows everything since the container was made. An update makes a
  new one, so older lines are gone.
- `docker compose exec budget cat /data/logs/budget.log` shows errors and warnings, kept across
  updates. When that file reaches 5 MB it becomes `budget.previous.log`, replacing the one before.
  Each line is JSON with the time in UTC. A problem that keeps coming back is written once an
  hour, and `repeats` says how often it came in between. If it stops within the hour, only its first line
  is there.

Keys, passcodes and tokens show as `[hidden]`.

## Still stuck?

Open an [issue](https://github.com/Logan-Dabney/budgeting-app/issues/new/choose) with the
version from the bottom of Settings and the relevant lines of the log
(Settings > **Recent problems** has a button to copy them).
Remove anything personal first: it can name your banks, accounts and home.
