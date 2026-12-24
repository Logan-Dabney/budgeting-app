# Budgeting app

[![CI](https://github.com/Logan-Dabney/budgeting-app/actions/workflows/ci.yml/badge.svg)](https://github.com/Logan-Dabney/budgeting-app/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/Logan-Dabney/budgeting-app)](https://github.com/Logan-Dabney/budgeting-app/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A self-hosted personal budgeting app. It links your bank, card and brokerage
accounts through [Plaid](https://plaid.com), sorts every transaction into a
category, and at the end of each month suggests where your leftover money should
go. It runs on your own computer and installs on your phone's home screen as a web
app, so there's no App Store, no Mac and no third-party budgeting service holding
your data.

<p align="center">
  <img src="docs/screenshots/budget.webp" width="200" alt="Budget: money left over this month and spending by category">
  <img src="docs/screenshots/insights.webp" width="200" alt="Insights: this week's spending and unusual charges">
  <img src="docs/screenshots/month-end.webp" width="200" alt="Month end: suggestions for leftover money">
  <img src="docs/screenshots/debt.webp" width="200" alt="Debt: payoff date and home equity">
</p>

<sub>All screenshots use the built-in demo data.</sub>

## Features

- **Linked accounts**: banks, cards, brokerages (Robinhood and others) and mortgage lenders through Plaid,
  synced every 6 hours. Banks Plaid doesn't have can come through
  [SimpleFIN](docs/simplefin.md), or [a file](docs/import.md), which also takes exports from YNAB, Mint and
  Actual. Add anything else (cash, a car, a home, crypto) by hand.
- **Automatic categories**: from Plaid's categories, overridden by your own rules ("anything from
  King Soopers is Groceries"), which the app suggests when you recategorize the same merchant twice.
- **Budget** per category, **split transactions**, **receipt photos** and **sinking funds** for
  irregular costs like car registration or Christmas.
- **Month end**: works out what's left and suggests where it goes, in order: fix budgets you keep
  going over, build an emergency fund, pay down high-interest debt and planned extra mortgage
  payments, stay on pace for goals, then split the rest between investing and savings. **It never moves money.**
- **Insights**: weekly summary, cash until payday, detected bills and subscriptions with price-rise
  alerts, a bill calendar with low-balance warnings, net worth over time, spending trends,
  investments, a retirement projection, a debt payoff planner, a mortgage payoff planner, home value
  and equity, and a year-round tax helper.
- **Ask your budget** (optional): ask questions in plain English, answered by Claude with read-only
  access to your data.
- **Notifications** on iPhone (iOS 16.4+): budget warnings, large charges, bill increases, new
  subscriptions, refunds, a Sunday summary, a monthly report and a year in review, each of which can be turned off.
- **Face ID** unlock (passkeys), **a sign-in for each person** in your home, **nightly encrypted backups**, **CSV and JSON export**, and **light and dark** themes.

The full list, screen by screen, is in [docs/features.md](docs/features.md).

## Try it in one minute

The demo uses made-up data and needs no Plaid account. With [Docker](https://docs.docker.com/get-docker/):

```sh
docker run --rm -p 8787:8787 -e DEMO_MODE=true ghcr.io/logan-dabney/budgeting-app:latest
```

Open http://localhost:8787 and use the passcode `demo-passcode`. Linking real accounts is
off in demo mode. Without Docker, see [Development](CONTRIBUTING.md#run-it-locally).

## Set it up for real

You need a computer that stays on (a home server, NAS or spare PC), Docker, and a free
Plaid account. The app is meant for one person or household on a private network.

1. [Install with Docker](docs/install.md): Windows, macOS or Linux, from the published image or from source.
2. [Get Plaid keys and link your accounts](docs/plaid.md), or [link them with SimpleFIN](docs/simplefin.md).
3. [Reach it from your phone](docs/phone.md) over HTTPS with Tailscale, and add it to your Home Screen.
4. [Turn on nightly backups](docs/backups.md).

Every setting is listed in the [configuration reference](docs/configuration.md). When something
goes wrong, see [troubleshooting](docs/troubleshooting.md).

## How it works

```
server/   Node.js (Express) server: Plaid, SQLite database, budget logic; also serves the app
web/      React app (Vite), installable to the home screen as a PWA
docs/     Setup guides and reference
```

One container runs the server and the web app. Data lives in a single SQLite file on a
Docker volume. Plaid access tokens are encrypted with a key only your server has. The
server only asks Plaid for read-only products, so it can't move money.

## Security

This app holds your financial data, so read [SECURITY.md](SECURITY.md) before exposing it
beyond your own computer. In short: keep it on a private network (Tailscale), use a long
passcode, encrypt the disk, and keep `ENCRYPTION_KEY` and `BACKUP_PASSPHRASE` in a password
manager. Report vulnerabilities privately as described there.

## Versions and updates

Releases follow [semantic versioning](https://semver.org). What changed in each is in the
[CHANGELOG](CHANGELOG.md) and on the [releases page](https://github.com/Logan-Dabney/budgeting-app/releases).
The running version is at the bottom of Settings. To update, see [Updating](docs/install.md#updating).

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). This is personal software, not financial or tax advice.
