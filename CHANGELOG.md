# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[semantic versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed
- The Activity list's `limit` can no longer be negative, which SQLite read as no limit at all. Ask's spending breakdown refuses a grouping named like a built-in (`constructor`) instead of failing.
- A large `AUTO_SYNC_HOURS` (597 or more) made the server sync with Plaid nonstop. It's now capped at 168 hours (#36).
- A passcode starting with `s_` could never unlock the app. Any passcode now works (#35).
- Unexpected server errors no longer send internal error text to the app (#45).
- A bad category `kind` returns 400 instead of a 500, and editing a category only changes its own fields (#39).
- `/api/digest?date=` checks the date (#40).
- Investment activity syncs use your `TIMEZONE` for today's date (#43).
- Deleting a category, changing a transaction's category or fund, and saving or deleting a rule now save all their steps together or not at all (#58, #59). Re-sorting transactions runs in one database transaction, which is much faster on a long history (#46).
- Syncs of the same connection no longer run twice at once; a second request waits for the running one (#37).
- Flipping months quickly no longer shows another month's data (#38).
- Activity says so when a month has more transactions than it can show, instead of silently cutting them off (#41).
- The app uses the server's `TIMEZONE` to decide which month it is (#42).
- A sync waiting behind another uses the connection's newest cursor, and skips a connection removed meanwhile.
- A bad month in `/summary`, `/months/:month/suggestions`, `/bill-calendar` or `/budgets/:month/:id` returns 400 instead of a 500.
- A fund due date or contribution date that isn't a real day (like `2026-02-30`) is refused with a 400.

### Added
- Limits on how many Ask questions can be sent: `ASK_LIMIT_PER_HOUR` (default 20) and `ASK_LIMIT_PER_DAY` (default 100). Over the limit, Ask answers 429 (#51).
- docs/configuration.md lists exactly what Ask sends to Anthropic (#52).
- Versioned database updates (`MIGRATIONS` in db.js, tracked with `PRAGMA user_version`), for changes adding a column can't make (#55).

### Changed
- Internal: transactions, split parts, receipt photos and tax tags each have a store class (`TransactionStore`, `TransactionSplitStore`, `ReceiptStore`, `TaxTagStore`). Each caller still writes only its own columns. Picking a category or fund by hand is the ordinary setter with source `'user'`, the bill calendar's and the rule preview's reads moved from their reports into `TransactionStore`, and the joins (a transaction with its category, split parts) are in a new transactions report. `db/data/transactions.ts` and the calendar report are gone. No change for users.
- Internal: sinking funds, fund contributions, month-end allocations and goals each have a store class (`FundStore`, `FundContributionStore`, `AllocationStore`, `GoalStore`). Hand-made and month-end contributions share one `insertFundContribution`, the near-copy fund lookups are `getFundById`, and undoing a month end reads its allocations in the order they were applied. Ask reads goals through `GoalStore` (the same five fields, now in display order). `db/data/funds.ts` and `goals.ts` are gone. No change for users.
- Internal: categories, auto-rules and month budgets each have a store class (`CategoryStore`, `RuleStore`, `MonthBudgetStore`). One getter with an option replaces near-copies (`getCategoryNamesInDisplayOrder('expense')`, `getRulesNewestFirst({ onlyWithFund: true })`), `getCategoryByName` is new, the rules list with category names moved to the rules report, and the default categories moved to `config/constants.ts`. `db/data/categories.ts` is gone. No change for users.
- Internal: alerts, push subscriptions, daily net worth, Face ID keys and sign-in sessions each have a store class (`AlertStore`, `PushSubscriptionStore`, `NetWorthSnapshotStore`, `PasskeyStore`, `SessionStore` in `server/src/db/stores/`), with their interfaces in `db/interfaces/` and row types in `db/types/`. Methods are verb-first (`getUnreadAlertCount`, `deleteExpiredSessions`), statements with two or more values use named values, and the monthly report's net worth reads moved into `NetWorthSnapshotStore`. `db/data/alerts.ts`, `history.ts` and `sessions.ts` are gone. No change for users.
- Internal: the settings table has the first store class (`server/src/db/stores/setting-store.ts`), with one small store per owner built on it (budget settings, tax settings, push keys, backup status, retirement plan) and their interfaces in `db/interfaces/`. Methods are verb-first (`getBudgetSettings`, `setTaxSetting`), and `getSettings`/`saveSettings` are now `getBudgetSettings`/`saveBudgetSettings`. No change for users.
- Demo mode never calls Plaid, even when real Plaid keys are set. Demo connections are now saved without an access token, and syncing skips any connection without one, instead of skipping ids that start with `demo-`. Database update `0002_blank_demo_tokens.sql` removes the made-up token from demo connections added by older versions (`npm run demo` or `DEMO_MODE`); it changes nothing else. Back up the database before updating, as with any database update: once this update has run, an older version (or a build from before it) refuses to start on that database until the backup is restored. Don't run `npm run demo` against your real database: clearing demo data also clears the net worth history and alerts.
- Internal: the demo-only database statements are gone. Demo seeding (`domains/demo/demo.ts`) writes through the ordinary methods, with new general ones for clearing (`deleteLinksByIdPrefix`, `deleteAllAlerts`, `deleteAllNetWorthSnapshots`), and its ids and values live only there.
- Internal: each outside-service client has its own folder, `server/src/clients/<service>/` (`plaid/`, `web-push/`, `rentcast/`, `anthropic/`), with the client in `<name>-client.ts` and its interface and types in `interfaces/<name>-client.ts`. `server/src/types/clients.ts` is gone, and the interfaces are renamed `IPlaidClient`, `IPushClient`, `IRentCastClient` and `IClaudeClient`. Only paths and names changed. No change for users.
- Internal: the types the server and the web app share moved from `shared/types.ts` to one file per area in `shared/types/` (`categories.ts`, `funds.ts`, `server.ts`), as `type` aliases. CONTRIBUTING.md has a new section, "Stores, services and names", with the design the server is moving to. No change for users.
- The database schema is now a folder of numbered SQL files (`server/src/db/migrations/`, starting with `0001_baseline.sql`). Each start runs only the files the database hasn't had yet, each in its own transaction, and records them in a new `schema_migrations` table with a checksum; the server refuses to start if a file that already ran was edited, or if one fails (that file is undone). An existing database is upgraded the old way once, checked against `0001_baseline.sql`, and recorded; no data changes. This replaces `MIGRATIONS` and `ADDED_COLUMNS`.
- Internal: ESLint now checks the web app's import rules: which folder of `web/src` may import which (one `@typescript-eslint/no-restricted-imports` block per folder; type-only imports allowed; only the sheets that save something may call `api/` from `components/`). CONTRIBUTING.md has the table. No change for users.
- Internal: the web app's new folder layout, step 4. The Insights screens (Insights, Bills, Trends, Invest, Retire, Debt with the mortgage payoff planner, Taxes, Ask) became TypeScript, with typed props, so all of `web/src` is now TypeScript. Only type annotations changed. No change for users.
- Internal: the web app's new folder layout, step 3. `main.jsx` and `App.jsx` became `main.tsx` and `App.tsx` (`index.html` loads `/src/main.tsx`), and the tab screens (sign-in, Budget, Activity, Month end, the monthly report, Accounts, Settings) became TypeScript, with typed props. The server's `/api/health` and `/api/info` answers are typed in `shared/types.ts`. Only paths and type annotations changed. No change for users.
- Internal: the web app's new folder layout, step 2. The shared UI pieces moved from `components.jsx` to `web/src/components/`, one TypeScript file each, with the sheets from `alerts.jsx` (`AlertsBell.tsx`), `funds.jsx` (`FundSelect.tsx`, `FundsCard.tsx` with its sheets), `goals.jsx` (`GoalSheet.tsx`) and `split.jsx` (`SplitEditor.tsx`, `SplitParts.tsx`), and the two pieces screens shared with each other (`DebtTermsSheet.tsx` from the Debt screen, `FaceIdGlyph.tsx` from the sign-in screen). The Debt screen's long date helper is now `longDate` in `utils/dates.ts`. The funds plan's shape is in `shared/types.ts`. Only paths and type annotations changed. No change for users.
- Internal: the web app's new folder layout, step 1. Its helpers moved to `web/src/utils/` (`dates.ts`, `format.ts`, `storage.ts`), talking to the server to `web/src/api/` (`api.js` split into `client.ts`, with `api()` and the session token, and `auth.ts`, with signing in; `faceid.ts`, `receipts.ts`, `push.ts`), `useApi` to `web/src/hooks/useApi.ts` and the fixed values to `web/src/constants.ts`, all as TypeScript. Tests moved to the same folders under `web/test/`. Only paths and type annotations changed. No change for users.
- Internal: ESLint now checks the server's import rules: which folder of `server/src` may import which (one `@typescript-eslint/no-restricted-imports` block per folder; type-only imports allowed) and no import cycles (`import-x/no-cycle`, from the new dev dependency `eslint-plugin-import-x`). CONTRIBUTING.md has the table. No change for users.
- Internal: thin routes, part b. The work the routes in `server/src/api/` still did moved into the domains: linking, exchanging and removing Plaid connections (`domains/accounts/link.ts`), changing a transaction's category or fund (`domains/transactions/edit.ts`), saving rules, adding, changing and removing your own accounts and refreshing a home's value (with today's net worth), the alerts list, push subscriptions, month budgets, tax tags and the bills summary. Routes now read the request, call the domain and send the result. Same status codes and responses. No change for users.
- Internal: thin routes, part a. Domain functions, routes and jobs take the database's parts (`Data` from `db/index.ts`: the areas, the reports, `transaction()` and, for backups, `snapshot()`) instead of the raw database; only `app.ts`, `index.ts`, the tests and `scripts/demo-data.js` turn a database into its parts with `dataFor`. No change for users.
- Internal: outside services behind narrow interfaces, part 2. RentCast is called only from `server/src/clients/rentcast.ts` (`estimateValue(address, details)`), and Claude only from `clients/anthropic.ts`, which also turns Anthropic's errors into the messages Ask shows. Their API keys stay in the clients and the settings; `index.ts` builds a client only when its key is set. The monthly RentCast cap is unchanged and still counted in the database before each request. The `fetchImpl` option of the app and the scheduler is gone; tests hand in clients instead. No change for users.
- Internal: outside services behind narrow interfaces, part 1. `server/src/clients/plaid.ts` now hands out a small Plaid client (`link`: link token, token exchange, removing a connection; `sync`: transactions, balances, liabilities, holdings, investment activity) instead of Plaid's SDK client, and still turns every Plaid failure into a `PlaidError`. Demo mode without Plaid keys gets a client that never calls Plaid, so syncing or removing a real connection there says "Plaid is off in demo mode." instead of Plaid's key error. `clients/webpush.ts` has `send(subscription, payload, keys)`. The interfaces live in `server/src/types/clients.ts`; `index.ts` builds the real clients, and tests and demo mode use stand-ins that fit them. No change for users.
- Internal: the server's new folder layout, step 5. `jobs.js` became `server/src/jobs/scheduler.ts`; the database tests and the schema snapshot moved to `server/test/db/`. `server/src` now holds only `index.ts`, `app.ts` and its folders. No change for users.
- Internal: the server's new folder layout, step 4. The routes moved from `server/src/routes/` to `server/src/api/` as TypeScript; reading the `Authorization` header, the session check and the passcode lockout adapter moved out of the sign-in routes into `api/middleware/auth.ts`; `app.js` and `index.js` became `app.ts` and `index.ts` (`npm start`, `npm run dev` and the Docker image run `src/index.ts`). Tests moved to `server/test/api/`. Only paths and type annotations changed. No change for users.
- Internal: the server's new folder layout, step 3. Insights, home value, taxes, alerts and push, Ask (`asklimit.js` is now `domains/ask/limits.ts`), sign-in, backups and demo data moved to `server/src/domains/<area>/` as TypeScript; `security.js` was split into the passcode lockout (`domains/auth/lockout.ts`) and the response headers (`api/middleware/headers.ts`); the Plaid and web-push wrappers moved to `server/src/clients/`. Tests moved with them. Only paths and type annotations changed. No change for users.
- Internal: the server's new folder layout, step 2. The logic for accounts, transactions, the budget, funds and planning moved to `server/src/domains/<area>/` as TypeScript (`categories.js` is now `domains/transactions/categorize.ts`), and their tests to `server/test/domains/`. Only paths and type annotations changed. No change for users.
- Internal: the server's new folder layout, step 1. The shared helpers moved to `server/src/utils/` (`dates.ts`, `money.ts`, `crypto.ts`, and `http-errors.ts` for `HttpError`, `badRequest` and `notFound`), the error handler to `server/src/api/middleware/errors.ts`, and the settings to `server/src/config/` (`config.ts`, `constants.ts`, `limits.ts`, `version.ts`). Moved files are TypeScript now; nothing else changed. No change for users.
- Every failed Plaid call is rethrown as a `PlaidError` (a 502 `HttpError` with Plaid's code and message and nothing else from the request), so `errors.js` no longer depends on Plaid. Unexpected errors log only their message and stack.
- Internal refactor, ahead of the server's new folder layout: the sign-in and Face ID routes, reading the `Authorization` header and the session check in front of the API moved to `server/src/routes/auth.ts`. `passkeys.js` (sessions, Face ID) and the passcode lockout in `security.js` now take plain values (the Origin header, the signed response, the token, the passcode) and never see the request. Status codes, messages, headers, lockout counting and session lifetimes are unchanged. No change for users.
- Internal refactor, ahead of the server's new folder layout: `config.js` no longer imports feature modules (the limit parsers it uses moved to `server/src/limits.ts`, their defaults to `constants.js`); the web-push library is called only from `server/src/webpush.ts`, and the push keys and allowed push services live together in `push.js`; budget settings moved to `server/src/settings.ts` and the planned mortgage extras for month end to `budget.js`, rules assigning funds to `categories.js`, and the default categories and emergency fund to `openDatabase`, so no server file imports another that imports it back. No change for users.
- ESLint now refuses SQL (`db.prepare()`, `db.exec()`) in `server/src` outside `server/src/db/`. The backup's copy of the database moved into `db/connection.ts` as `snapshot()`.
- The read-only queries behind sinking fund spending, recurring bills, spotting mortgage payments, the home summary, the bill calendar, the debt planner, investments, rule counts, previews and suggestions, and the Activity list moved into `server/src/db/data/reports/` too. The Activity list still builds its SQL from the filters on each call. Apart from the backup's `VACUUM INTO` and the offline scripts in `server/scripts/`, all of the server's SQL is now in `server/src/db/`. The SQL is unchanged.
- The read-only queries behind the budget summary, the monthly report, spending trends, the cash forecast, alerts and the weekly digest, the tax summary and Ask moved into `server/src/db/data/reports/`, one file per feature, each prepared once. Ask's transaction search and spending breakdown still build their SQL from the filters on each call. Two single-table reads joined their areas (the oldest transaction date, the expense category names). The SQL is unchanged.
- Writes to alerts and push subscriptions go through `server/src/db/data/alerts.ts`, and writes to the daily net worth snapshots through `server/src/db/data/history.ts`, each split into parts for each kind of caller (raising alerts, the alert list, push subscriptions, demo data; recording and reading snapshots, demo data) with the lookups that go with them. Callers still reach the whole area for now. The SQL is unchanged.
- Face ID keys and sign-in sessions are read and written through `server/src/db/data/sessions.ts`, split into a part for each (passkeys, sessions). Only a hash of each session token reaches it, as before, and the rules for when a session ends stay in `passkeys.js`. Callers still reach the whole area for now. The SQL is unchanged.
- Writes to bank connections, accounts, holdings, investment activity, mortgage details and mortgage payoff plans go through `server/src/db/data/accounts.ts`, and writes to home values and the RentCast request count through `server/src/db/data/home.ts`, each split into parts for each kind of caller (linking, Plaid sync, investment sync, accounts you enter, mortgages, balances the app estimates, demo data; home details, the RentCast monthly cap, value refreshes, demo data) with the lookups that go with them. Plaid access tokens are stored and read encrypted as before; encrypting them stays with the callers. Callers still reach the whole area for now. The SQL is unchanged.
- Writes to sinking funds, fund contributions and month-end allocations go through `server/src/db/data/funds.ts`, and writes to goals through `server/src/db/data/goals.ts`, each split into parts for each kind of caller (fund edits, contributions, month end, demo data; goal edits, month end, the emergency fund made on first start, demo data) with the lookups that go with them. The emergency fund is now made by `goals.js`, right after the default categories as before. Callers still reach the whole area for now. The SQL is unchanged.
- Writes to categories, auto-rules and month budgets go through `server/src/db/data/categories.ts`, split into parts for each kind of caller (the category list and its edits, rules, month budgets, the default categories made on first start, demo data), with the lookups that go with them. Callers still reach the whole area for now. The SQL is unchanged.
- Writes to transactions, split parts, receipt photos and tax tags go through `server/src/db/data/transactions.ts`, split into parts for each kind of caller (Plaid sync, category sorting, funds, splits, receipts, tax tags, demo data), each with only the columns it changes and the lookups that go with them. Callers still reach the whole area for now; later steps hand each one only its part. The SQL is unchanged.
- Settings are read and written through `server/src/db/data/settings.ts`, which gives each owner (budget settings, push keys, backup status, retirement plan, tax options) access to its own keys only. The budget settings list moved to `constants.js`.
- The server's database code moved from `db.js` into `server/src/db/` (`connection.ts`, `schema.ts`, `migrations.ts`, `index.ts`), unchanged. A schema snapshot test checks that new and upgraded databases end up with the same table definitions, columns, keys, indexes, view and triggers as before.
- TypeScript tooling, the first step of moving the code to TypeScript: `tsconfig.json` and `npm run typecheck` (part of `npm run lint`, so CI runs it) in server and web, typescript-eslint, a `shared/` folder for types both apps use, and tests, Prettier and ESLint that pick up `.ts` and `.tsx` files. No code is converted yet. The server now needs **Node.js 22.18 or later**, which runs `.ts` files without a build step.
- **Signing in with the passcode now gives a session.** The app sends the passcode once, to `POST /api/login`, and from then on sends only a session token (`Authorization: Session <token>`). The phone keeps the session for 30 days without use instead of keeping the passcode, and changing `APP_PASSCODE` signs out every device. An app that kept the passcode trades it for a session on its first start after updating. Scripts can send `Authorization: Passcode <passcode>`. The old `Bearer` header still works for now and will be removed in a later release. Requests with no `Authorization` header no longer count toward the wrong-passcode lockout.
- Turning on Face ID asks for the passcode again, so a signed-in phone or a stolen session can't add a Face ID key of its own.
- `fund_id` on transactions, splits and rules is now a foreign key to funds, so deleting a fund clears it everywhere. Existing databases are updated on the first start; back up first if you haven't turned on backups (#56).
- `/api/health` no longer shows the version or Plaid environment without a login. They moved to `/api/info`, behind the passcode (#62).
- CI tests the server on Node 26, the version the Docker image runs (#44).
- Tests for the web app (Vitest): the API helper, passcode storage, `useApi` and the month helpers, run in CI (#50).
- Shared helpers moved to one utility file per domain (dates, money, constants, hooks, storage) on server and web, with the rule written down in CONTRIBUTING.md and CLAUDE.md.
- Prettier and ESLint (with the React hooks rules for the app) for server and web, checked in CI (#48, #49).
- The server's routes are split into one `express.Router` per area in `server/src/routes/`, with their SQL moved into feature modules (`goals.js`, `transactions.js`, `categories.js`) (#54).
- The server signals errors one way: an `HttpError` (server/src/errors.js) handled by one error middleware. `wrap` is gone, since Express 5 passes errors from async routes on its own (#53).

## [1.0.0] - 2026-12-04

The first public release.

### Added

- **Demo mode**: `DEMO_MODE=true` starts the app with made-up data and no Plaid keys, so
  anyone can try it with one `docker run`.
- **Version in Settings**, and `version` and `demo` in `/api/health`.
- Published Docker image at `ghcr.io/logan-dabney/budgeting-app` for `linux/amd64` and
  `linux/arm64`.
- CI that runs the tests, builds the app and starts the Docker image on every pull request.
- Documentation: install, Plaid, phone, backups, configuration reference, troubleshooting,
  security policy and contributing guide.
- MIT license.

### Changed

- `web/dist` is no longer committed; Docker builds it.
- Sync skips demo connections, and removing one doesn't call Plaid.

### Features in this release

Everything built before the first public release:

- Linked accounts through Plaid: banks and cards, brokerages (Robinhood and others) and
  mortgage lenders (Plaid Liabilities), plus accounts you add by hand.
- Automatic categories with auto-rules (amount ranges, new-only rules, and a rule offered
  after you move the same merchant twice), split transactions and receipt photos.
- Monthly budgets, sinking funds with groups, savings goals and an emergency fund.
- Month end suggestions for leftover money, and a monthly report sent on the 1st.
- Insights: weekly summary, cash until payday, bills and subscriptions with price-rise
  alerts, a bill calendar with low-balance warnings, net worth, spending trends,
  investments, a retirement projection, a debt payoff planner (avalanche or snowball), a
  mortgage payoff planner, home value and equity (RentCast) and a tax helper.
- Ask your budget, answered by Claude (optional).
- Alerts and iPhone push notifications, Face ID unlock with passkeys, and a light and
  dark design.
- Docker Compose setup, a hardened server (local-only by default, passcode lockout,
  encrypted Plaid tokens) and nightly encrypted backups.

[Unreleased]: https://github.com/Logan-Dabney/budgeting-app/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Logan-Dabney/budgeting-app/releases/tag/v1.0.0
