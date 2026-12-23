# Backups

Every night (3 AM by default, in your `TIMEZONE`) the app saves an encrypted copy of the
database, receipt photos included, to a folder you choose. Point it at a folder that
leaves the server: a cloud-synced folder (OneDrive, Dropbox, iCloud Drive) or another
physical drive.

It keeps the newest backup from each of the last 14 days that have one and from each of
the last 12 months, and deletes older ones. A run of failed nights never eats into the
backups you already have. Settings > **Backups** shows when the last one ran and has a
**Back up now** button. If no backup succeeds for 36 hours, you get an alert.

Backups are off until you set a passphrase.

## What's not in a backup

- `ENCRYPTION_KEY`, in your `.env` (or `server/.env`): without it every linked bank has to be
  linked again, and keys saved in the app have to be entered again.
- The backup passphrase: without it the backups can't be opened. One saved in the app can't be got
  back from a backup, because the backup is locked with it.
- The log files (`/data/logs`). Nothing needs them after a restore.

Keep both in your password manager, not only on the server. When you change the passphrase, keep
the old one too: backups made before still need it.

## Turn it on

1. **Make the backup folder.** For a cloud folder, its sync app must be signed in on the
   server as the user that runs Docker. Windows example:
   ```powershell
   New-Item -ItemType Directory -Force "$env:USERPROFILE\OneDrive\Budget backups"
   ```
   A network share (`\\nas\...`) doesn't work directly with Docker Desktop; use a synced
   folder or a local drive.

2. **Tell Docker where it is** with `BACKUP_HOST_DIR`. It must go in the `.env` file
   **next to `compose.yaml`**, because Docker Compose reads it to mount the folder:
   - Installed from the published image: that's the `.env` you already have. Add
     `BACKUP_HOST_DIR=C:\Users\you\OneDrive\Budget backups`.
   - Installed from source: it's a separate `.env` in the repo folder, **not**
     `server\.env`. From the repo folder:
     ```powershell
     Add-Content -Encoding ascii .env "BACKUP_HOST_DIR=$env:USERPROFILE\OneDrive\Budget backups"
     ```

   Without it, backups go to a `backups` folder next to `compose.yaml`, which is on the
   same server.

3. **Choose a passphrase** of at least 12 characters (let your password manager make one
   and save it there). Enter it in the app, in Settings > **Keys and services** > Backups, where
   the hour and how many to keep are too. Or add it to the file with your other secrets (`.env`
   or `server\.env`):
   ```sh
   BACKUP_PASSPHRASE=your-long-passphrase
   ```
   Optional: `BACKUP_HOUR=3`, `BACKUP_KEEP_DAILY=14`, `BACKUP_KEEP_MONTHLY=12`.

4. **Recreate the container** so it picks up the new folder, then make the first backup:
   ```sh
   docker compose up -d --force-recreate
   ```
   Tap **Back up now** in Settings > Backups. A file named like
   `budget-2026-12-04-0300.db.gz.enc` should appear in the folder.

Files are gzip-compressed and encrypted with AES-256-GCM, using a key derived from the
passphrase with scrypt, before they leave the container.

## Restore a backup

Use the same passphrase the backup was made with (the script asks for it when the one in `.env`
doesn't open the backup) and, for linked banks to keep
working and people you added to sign in, the same `ENCRYPTION_KEY`.

1. Decrypt it into a `restore` folder:
   ```powershell
   docker compose run --rm --no-deps -v "${PWD}\restore:/restore" budget node scripts/restore-backup.js /backups/budget-2026-12-04-0300.db.gz.enc /restore/budget.db
   ```
2. Put it in place:
   ```powershell
   docker compose stop
   docker compose run --rm --no-deps -v "${PWD}\restore:/restore" budget sh -c "rm -f /data/budget.db-wal /data/budget.db-shm && cp /restore/budget.db /data/"
   docker compose start
   ```
3. If you have added people, check Settings > People: someone you removed since the backup is back, with
   the passcode they had.
4. Delete the `restore` folder: that copy isn't encrypted.
5. If the backup is from before you added anyone in Settings > People and your phone's sign-in shows a
   name, clear it and use your passcode alone.

On macOS or Linux use `"$PWD/restore:/restore"`.

## A one-off copy

Before a big change, an unencrypted copy into `backups` next to `compose.yaml`. Safe
while the app runs:

```powershell
docker compose run --rm --no-deps -v "${PWD}\backups:/copies" budget node scripts/backup.js /copies/budget-$(Get-Date -Format yyyy-MM-dd).db
```
