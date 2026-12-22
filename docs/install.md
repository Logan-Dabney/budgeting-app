# Install with Docker

The app runs as one container: the server, the web app and a SQLite database on a
Docker volume. Run it on a computer that stays on (a home server, NAS or spare PC).
Your phone reaches it over your private network, set up in [phone.md](phone.md).

There are two ways to install:

- **[From the published image](#option-a-from-the-published-image)** (recommended): no
  source code, updates with `docker compose pull`.
- **[From source](#option-b-from-source)**: clone the repo and build the image yourself.
  Use this if you want to change the code.

Either way you need [Docker](https://docs.docker.com/get-docker/) (Docker Desktop on
Windows and macOS, Docker Engine on Linux). Images are published for `linux/amd64` and
`linux/arm64`, so a Raspberry Pi 4/5 or Apple Silicon Mac works too.

Before you start, make two secrets. Keep both in your password manager:

- `ENCRYPTION_KEY`: 32 random bytes, base64. It encrypts your Plaid connections. **If you
  lose it, every bank has to be linked again.** Make one with
  `docker run --rm node:22-slim node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
- `APP_PASSCODE`: what you type to unlock the app, at least 12 characters. Running the
  same command again gives a good one.

## Option A: from the published image

1. Make a folder for the app, for example `~/budget` (or `C:\budget` on Windows), and in
   it create `compose.yaml`:

   ```yaml
   services:
     budget:
       image: ghcr.io/logan-dabney/budgeting-app:1   # newest 1.x release
       container_name: budgeting-app
       restart: unless-stopped
       env_file: .env
       environment:
         HOST: 0.0.0.0
         PORT: "8787"
         DATABASE_PATH: /data/budget.db
         BACKUP_DIR: /backups
       ports:
         - "127.0.0.1:8787:8787"   # only this computer; Tailscale adds HTTPS for your phone
       volumes:
         - budget-data:/data
         - ${BACKUP_HOST_DIR:-./backups}:/backups
   volumes:
     budget-data:
       name: budget-data
   ```

   The tag `1` follows every 1.x release but never jumps to 2.0, which may need you to
   do something. Use `latest` to always get the newest, or an exact version like `1.0.0`
   to update only when you choose.

2. Next to it, create `.env` with these lines (all settings are in the
   [configuration reference](configuration.md)):

   ```sh
   APP_PASSCODE=a-long-passcode-you-made
   ENCRYPTION_KEY=the-key-you-made
   TIMEZONE=America/New_York
   ```

   Plaid keys and the rest are entered in the app later. To look around with made-up data first, run
   the [demo](../README.md#try-it-in-one-minute) instead: it keeps its data apart from yours.

3. Start it:

   ```sh
   docker compose up -d
   docker compose ps          # shows "Up", then "(healthy)" after a minute
   ```

4. Open http://localhost:8787 on that computer and unlock with your passcode. Budget starts with
   **Set up your budget**: add your Plaid keys ([plaid.md](plaid.md) says where to get them), add
   your accounts, set your budgets. Settings > Setup steps brings it back later.
5. To use it on your phone, go to [phone.md](phone.md). Do this before linking Chase or another
   bank with its own sign-in page: those need the HTTPS address it sets up.

## Option B: from source

Shown for Windows (PowerShell); on macOS or Linux the commands are the same apart from
the paths and `notepad`.

1. Install Docker Desktop (it sets up WSL 2 and asks for a restart), Git and Tailscale:
   ```powershell
   winget install Docker.DockerDesktop Git.Git Tailscale.Tailscale
   ```
   Open Docker Desktop once, then in **Settings > General** turn on
   **Start Docker Desktop when you sign in to your computer**.
2. Get the code:
   ```powershell
   git clone https://github.com/Logan-Dabney/budgeting-app C:\repos\budgeting-app
   cd C:\repos\budgeting-app
   ```
3. Create `server\.env`. **If you already have one, skip this step**: copying the
   example over it would wipe your `ENCRYPTION_KEY`.
   ```powershell
   if (Test-Path server\.env) { "server\.env already exists, keep it" } else { Copy-Item server\.env.example server\.env }
   notepad server\.env
   ```
   Fill in `ENCRYPTION_KEY`, `APP_PASSCODE` and `TIMEZONE`, and save. Plaid keys are entered in the app.
   `HOST`, `PORT` and `DATABASE_PATH` in this file are ignored inside the container;
   `compose.yaml` sets them.
4. Build and start it:
   ```powershell
   docker compose up -d --build
   docker compose ps
   ```
5. Check it. This should print `200`:
   ```powershell
   (Invoke-WebRequest http://localhost:8787 -UseBasicParsing).StatusCode
   ```
   Then carry on from step 4 above.

In this layout secrets live in `server\.env`, and `BACKUP_HOST_DIR` goes in a separate
`.env` in the repo folder next to `compose.yaml` (see [backups.md](backups.md)).

## After a reboot

The container restarts by itself when Docker starts. On Windows and macOS, Docker
Desktop only starts when someone signs in, so if the computer reboots after a power cut
or update, the app stays down until you sign in. To avoid that on Windows, set it to sign
in automatically (for example with Microsoft's free
[Autologon](https://learn.microsoft.com/sysinternals/downloads/autologon)) and lock the
screen. On Linux, Docker Engine starts at boot with no sign-in.

The database lives in the `budget-data` volume, which on Windows and macOS is inside
Docker Desktop's disk image. Turn on disk encryption (BitLocker, FileVault, LUKS) for the
drive that holds it.

## Everyday commands

Run these from the folder with `compose.yaml`:

```sh
docker compose logs -f budget     # see what it's doing (Ctrl+C to stop watching)
docker compose exec budget cat /data/logs/budget.log   # errors and warnings, older ones too
docker compose up -d              # after changing .env (picks up the change)
docker compose down               # stop it (the data stays in the volume)
```

**`docker compose down -v` deletes the database volume.** Leave off `-v` unless you
mean it and have a backup.

## Updating

Read the [CHANGELOG](../CHANGELOG.md) first: a new major version (2.0, 3.0) may need a
step from you, and the notes say which.

From the published image:

```sh
docker compose pull && docker compose up -d
```

From source:

```sh
git pull; docker compose up -d --build
```

Your data, settings and linked accounts carry over. The version you're running is at
the bottom of Settings.

## Moving from a non-Docker install

If you ran the server before with `npm start` (by hand, as a scheduled task or with
pm2), stop it for good first: both use port 8787, and both writing the same database
would corrupt it.

1. Stop the old server and anything that starts it again (a scheduled task, pm2,
   a Startup folder shortcut). Check nothing is left on port 8787:
   ```powershell
   Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue
   ```
2. Copy `server\data` somewhere safe.
3. Keep your existing `server\.env`; it must have the same `ENCRYPTION_KEY`.
4. Create the container without starting it, copy the old database in, then start it:
   ```powershell
   docker compose up --no-start --build
   docker compose run --rm --no-deps -v "${PWD}\server\data:/restore" budget sh -c "rm -f /data/budget.db-wal /data/budget.db-shm && cp /restore/budget.db /data/ && if [ -f /restore/budget.db-wal ]; then cp /restore/budget.db-wal /data/; fi"
   docker compose up -d
   ```

## Other hosts

The `Dockerfile` runs anywhere that runs containers. `fly.toml` deploys to
[Fly.io](https://fly.io) (one small machine plus a 1 GB volume; check their pricing):

```sh
fly launch --no-deploy --copy-config   # pick a unique app name
fly volumes create budget_data --size 1
fly secrets set PLAID_CLIENT_ID=... PLAID_SECRET=... APP_PASSCODE=... ENCRYPTION_KEY=...
fly deploy
```

A public host puts the app on the internet, protected only by the passcode. Read
[SECURITY.md](../SECURITY.md) first; a home server behind Tailscale is the safer setup.
