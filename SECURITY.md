# Security

This app stores your financial data and long-lived access to your bank accounts, so it's
built to run on a private network for one person or household.

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately through
[GitHub's private vulnerability reporting](https://github.com/Logan-Dabney/budgeting-app/security/advisories/new)
with steps to reproduce and the version (bottom of Settings). You'll get a reply within a
week. Fixes ship in a patch release noted in the [CHANGELOG](CHANGELOG.md).

Only the latest release gets security fixes.

## How the app protects your data

- **Read-only bank access.** The app only asks Plaid for read-only products
  (transactions, investments, liabilities). It can't move money.
- **Encrypted bank connections.** Plaid access tokens are encrypted (AES-256-GCM) with
  `ENCRYPTION_KEY`, which lives only in your `.env`, never in the image or the database.
- **Passcode with lockout.** The app sends `APP_PASSCODE` (at least 12 characters) to
  `/api/login` and gets a session token back; every other call carries only that token
  (`Authorization: Session <token>`). It's sent again only when you type it to set up Face ID or
  change keys. The phone keeps the session, never the passcode, and it ends after 30 days
  without use. Changing `APP_PASSCODE` ends every passcode session. After 5 wrong passcodes the
  server refuses sign-in and passcode requests for a minute, doubling up to an hour; devices
  already signed in keep working.
- **A sign-in for each person.** People you add in Settings > People have their own passcode, kept as
  a scrypt hash mixed with `ENCRYPTION_KEY`, so a copy of the database alone can't be used to guess
  it. Wrong passcodes are counted for each person. Only you, the owner, can reach keys, people,
  backups and recent problems, or delete an account everyone sees with its history; a bank is
  unlinked by whoever linked it. Everyone sees all the money, except accounts someone keeps private:
  those the app shows only to them, but they aren't encrypted for them, so whoever runs the server can
  read them in the database, its backups and at the bank connection. The owner can also set a member a new
  passcode and sign in as them. That signs the member out everywhere, and the app tells them. Someone who can reach the sign-in screen can find out which names exist, and whoever runs
  the server can read its database.
- **Face ID** uses passkeys (WebAuthn). Its sessions live in memory only and end after 30
  minutes without use. Adding a Face ID key needs the passcode again, so a signed-in phone or a
  stolen session can't add a key of its own.
- **Keys and settings changed in the app.** Keys and the backup passphrase are encrypted in the
  database with `ENCRYPTION_KEY` and never sent back whole: the app shows the last 4 characters of
  an API key, and only that a passphrase is set. Changing them, or a spending limit, needs
  the passcode again, which then covers that phone or browser for 10 minutes. Wrong tries count
  toward the same lockout.
- **Local by default.** The server listens on `127.0.0.1`. In Docker it's published on the
  host's `127.0.0.1` only, and Tailscale adds HTTPS inside your private network.
- **Encrypted backups.** Nightly backups are encrypted with `BACKUP_PASSPHRASE`
  (AES-256-GCM, scrypt key) before they leave the container.
- **Limited outside calls.** Data only goes to Plaid, plus Anthropic if you turn on Ask
  and RentCast (the home's address) if you turn on home value estimates.
- **No secrets in logs.** Plaid errors are logged without request headers.

## What you need to do

- **Keep it private.** Reach it through Tailscale (or another VPN). Don't port-forward it
  or use Tailscale Funnel: on the public internet it's protected only by the passcode.
- **Use a long, random passcode.**
- **Encrypt the disk.** Transactions and balances in the SQLite database aren't
  encrypted at rest. Turn on BitLocker, FileVault or LUKS for the drive with the Docker
  volume.
- **Keep `ENCRYPTION_KEY` and `BACKUP_PASSPHRASE` in a password manager**, apart from
  your backups.
- **Stay updated.** See [Updating](docs/install.md#updating).
- **Don't share your passcode.** Whoever uses it is you to the app. Add them in Settings > People. If
  you shared it before, change `APP_PASSCODE`, restart, remove their device in Settings > Face ID, and turn off notifications on
  your other phones in Settings > Alerts.
- **If you lose your phone**, change `APP_PASSCODE`, restart, remove the phone in Settings > Face ID, and turn off
  notifications on your other phones in Settings > Alerts. For a phone of
  someone you added, set a new passcode for them in Settings > People.
- **Never commit `.env`.** The repo's `.gitignore` excludes it.
- **Demo mode is for trying the app.** Its passcode is public, so don't put real data
  behind it.
