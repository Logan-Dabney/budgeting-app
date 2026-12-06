# Contributing

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

- **Bugs and ideas**: open an [issue](https://github.com/Logan-Dabney/budgeting-app/issues/new/choose).
  Leave out real balances, account numbers and anything else personal, including in logs
  and screenshots. The demo data is good for screenshots.
- **Security problems**: report them privately, as described in [SECURITY.md](SECURITY.md).
- **Bigger changes**: open an issue first to talk it through, so your work fits.

## Run it locally

Needs Node.js 22.18 or later (`node --version`), which runs TypeScript files directly.

```sh
git clone https://github.com/Logan-Dabney/budgeting-app
cd budgeting-app
cd server && npm install && cd ../web && npm install && cd ..
```

Then, in two terminals:

```sh
cd server && DEMO_MODE=true npm run dev   # API on http://localhost:8787, made-up data
cd web && npm run dev                     # app on http://localhost:5173, calls the API through a proxy
```

Open http://localhost:5173 and use the passcode `demo-passcode`. On Windows PowerShell,
set the variable with `$env:DEMO_MODE="true"; npm run dev`.

To work against Plaid's sandbox instead, copy `server/.env.example` to `server/.env`, run
`npm run gen-key` for `ENCRYPTION_KEY` and `APP_PASSCODE`, and add your sandbox keys (see
[docs/plaid.md](docs/plaid.md)). `npm run sandbox-link` links a fake bank without the UI.

To try the production build the way Docker runs it: `cd web && npm run build`, then
`cd server && npm start` and open http://localhost:8787.

## Project layout

```
server/src/index.ts  starts the server and the jobs
server/src/app.ts    builds the Express app: middleware, then the api/ routes
server/src/config/  settings from the environment (config.ts), fixed values (constants.ts),
                 the limit parsers (limits.ts) and the version (version.ts)
server/src/api/     one express.Router per area. A route reads and checks the request, calls a domain
                 function (or a data part for a plain read) and sends the result
                 api/auth.ts: sign-in and Face ID routes
server/src/api/middleware/  what runs around the routes: auth.ts (the Authorization header,
                 the session check, the passcode lockout), errors.ts (the error handler),
                 headers.ts (the security headers)
server/src/domains/ the logic, one folder per area (accounts/, transactions/, budget/, funds/,
                 planning/, insights/, home/, taxes/, alerts/, ask/, auth/, backup/, demo/);
                 plain values in and out, no Express objects
server/src/clients/ the outside services' libraries, wrapped, one folder each (plaid/, web-push/,
                 rentcast/, anthropic/): <name>-client.ts builds the client, and
                 interfaces/<name>-client.ts holds the narrow interface it fills (IPlaidClient,
                 IPushClient, IRentCastClient, IClaudeClient) and its types; built in index.ts
server/src/db/      all SQL (see "Changing the database")
server/src/jobs/    scheduler.ts: what runs after each sync and on a timer
server/src/utils/   helpers every area uses: dates, money, encryption, HTTP errors
server/test/     node:test tests, no network or keys needed, in the same folders as src/
                 (test/api/, test/domains/, test/db/, test/clients/)
server/scripts/  demo data, backups, key generation, token recovery
web/src/         React app (see "The web app's layout" below)
shared/          TypeScript types the server and the web app both use (types only)
docs/            setup guides and reference
```

### Which folder may import which

ESLint checks these (`npm run lint`), one block per folder in `server/eslint.config.js`. Importing
only types (`import type`) is always allowed, so any folder may name a type from a client's `interfaces/`,
`db/` (`Data`, row types) or `shared/types.ts`.

| Folder | May import | Never |
| --- | --- | --- |
| `api/` | domains, utils, config, `api/middleware/`; the database parts it is handed | clients, jobs, another route file, the database code |
| `domains/<area>` | other areas, clients, utils, config; the database parts it is handed | api, jobs, Express, the database code |
| `clients/` | utils, config, the outside service's own library | api, domains, db, jobs |
| `jobs/` | domains, utils, config; the database parts it is handed | api, clients, the database code |
| `db/` | utils, config | api, domains, clients, jobs |
| `config/` | utils | everything else in the app |
| `utils/` | nothing else in the app | |

Only `clients/` imports an outside service's library (Plaid, web-push, the Anthropic SDK).
`index.ts` and `app.ts` are where everything is built and handed in, so they may import
anything. No file in `server/src` may import a file that imports it back, directly or through
others (`import-x/no-cycle`; type-only imports don't count). When a rule gets in the way, move
the code to the folder it belongs in rather than turning the rule off.

### The web app's layout

```
web/src/main.tsx  starts the app (index.html loads it); App.tsx: the tabs, sign-in and locking
web/src/styles.css
web/src/api/        talking to the server: client.ts (api(), the session token), auth.ts (signing
                 in), faceid.ts, receipts.ts, push.ts
web/src/screens/    one file per screen
web/src/components/ shared UI pieces, one per file (Sheet.tsx, Section.tsx, MonthPicker.tsx,
                 LineChart.tsx, ErrorNote.tsx, ...) and the sheets (GoalSheet.tsx, ...); the ones
                 that save something call api/ themselves (AlertsBell, DebtTermsSheet,
                 FundsCard, SplitEditor)
web/src/hooks/      React hooks, one per file (useApi.ts)
web/src/utils/      helpers with no app imports: dates.ts, format.ts (money), storage.ts
web/src/constants.ts  fixed values and lists
web/test/        Vitest tests, in the same folders as src/
```

ESLint checks which web folder may import which (`npm run lint` in `web/`, one block per folder in
`web/eslint.config.js`). As on the server, importing only types (`import type`) is always allowed.

| Folder | May import | Never |
| --- | --- | --- |
| `screens/` | components, hooks, api, utils, `constants.ts`, other screens (Insights shows its views) | `App.tsx` |
| `components/` | other components, hooks, utils, `constants.ts` | screens, `App.tsx`, api (except the sheets that save something: `AlertsBell`, `DebtTermsSheet`, `FundsCard`, `SplitEditor`) |
| `hooks/` | api, utils, `constants.ts` | screens, components, `App.tsx` |
| `api/` | utils, `constants.ts` | screens, components, hooks, `App.tsx` |
| `utils/` | other files in `utils/` | everything else in the app |
| `constants.ts` | nothing in the app | |

`main.tsx` and `App.tsx` put the app together, so they may import anything. A new component that
saves something goes in `SAVING_COMPONENTS` in `web/eslint.config.js`.

### Where shared code lives

A helper that more than one file uses goes in the utility file for its domain, never in a
screen, route or feature module that happens to need it first. Check these before writing a
new one, and don't keep a local copy of one that exists:

| Domain | Server | Web app |
| --- | --- | --- |
| Dates, months, time zones | `server/src/utils/dates.ts` | `web/src/utils/dates.ts` |
| Money (rounding, formatting) | `server/src/utils/money.ts` | `web/src/utils/format.ts` |
| Fixed values and lists | `server/src/config/constants.ts` | `web/src/constants.ts` |
| Errors | `server/src/utils/http-errors.ts` | |
| Talking to the server | | `web/src/api/client.ts` (token and `api()` only); one file per area in `web/src/api/` |
| React hooks | | `web/src/hooks/`, one file per hook |
| Browser storage | | `web/src/utils/storage.ts` |
| Shared UI pieces | | `web/src/components/`, one file per piece |

A helper used by one file only can stay in that file. When a second file needs it, move it.
A new domain with two or more helpers gets its own file, added to this table.

The server uses Node's built-in SQLite (`node:sqlite`). Database code lives in `server/src/db/`
(see below), and schema changes must work on an existing database.

Errors: throw `badRequest`, `notFound` or `new HttpError(status, message)` from
`server/src/utils/http-errors.ts`; the message is shown in the app. Anything else becomes a generic 500.

## TypeScript

The code is moving to TypeScript a piece at a time; JavaScript and TypeScript files live side by
side until then. New files are `.ts` (`.tsx` for React components).

- The server has no build step: Node strips the types and runs the file. So use only syntax that
  can be erased: no `enum`, no namespaces, no constructor parameter properties. Use a union like
  `'expense' | 'income'` or an `as const` object instead.
- Import a file by its real name, extension included: `import { round2 } from './money.ts'`.
- Import types with `import type`. Types used by both apps go in `shared/types.ts`, and nothing
  in `shared/` may hold a value, so neither app needs that folder when it runs.
- `npm run typecheck` (also part of `npm run lint`) checks types with `tsconfig.json`. Types are
  never checked at run time, so request bodies keep their checks.

## Changing the database

`server/src/db/` holds the database code:

| File | What it holds |
| --- | --- |
| `connection.ts` | Opening SQLite, `transaction()`, `changeSchema()` and `snapshot()` (backups) |
| `migrations/` | The schema as numbered SQL files: `0001_baseline.sql`, then one file per change |
| `migrate.ts` | Runs the files in `migrations/` that haven't run yet, and records them in `schema_migrations` |
| `legacy.ts` | Frozen: how databases made before the SQL files were upgraded. Never changed |
| `schema.ts` | The `transaction_lines` view |
| `index.ts` | `openDatabase()`: import the database from here |
| `rows.ts` | `row()` and `rows()`, which name the shape a query returns |
| `data/<area>.ts` | All SQL for one area (settings, transactions, categories, funds, goals, accounts, home, sessions, alerts, history), returned as narrow parts |
| `data/reports/<feature>.ts` | Read-only queries for one feature that reads across tables (budget, report, trends, forecast, alerts, taxes, ask, funds, recurring, mortgage, home, calendar, debt, investments, rules, activity) |

SQL for an area lives in its `data/` file, which prepares its statements once and returns small
named parts, one per kind of caller (for settings: `budget`, `vapid`, `backupStatus`,
`retirementPlan`, `tax`; for transactions, which also covers splits, receipts and tax tags:
`read`, `sync`, `categorize`, `funds`, `splits`, `receipts`, `taxTags`, `demo`; for categories,
which also covers rules and month budgets: `read`, `edit`, `rules`, `monthBudgets`, `seed`,
`demo`; for funds, which also covers contributions and month-end allocations: `read`, `edit`,
`contributions`, `monthEnd`, `goalAllocations`, `demo`; for goals: `read`, `edit`, `monthEnd`,
`seed`, `demo`; for accounts, which also covers connections, holdings, investment activity,
mortgage details and payoff plans: `read`, `link`, `sync`, `investments`, `manual`, `mortgage`,
`estimates`, `demo`; for home, which covers home values and the RentCast request count:
`details`, `rentcast`, `refresh`, `demo`; for sessions, which also covers Face ID keys:
`passkeys`, `sessions`; for alerts, which also covers push subscriptions: `raise`, `inbox`,
`push`, `demo`; for history, the daily net worth snapshots: `netWorth`, `demo`). Every write
(insert, update, delete) in `server/src` now goes through these areas (`scripts/restore-tokens.js`
still writes tokens itself).

A feature that reads across tables (anything reading the `transaction_lines` view among them)
keeps its queries in `data/reports/<feature>.ts`: read-only, prepared once, returned as one
small part under `reports` (`data.reports.budget.monthCategories(...)`). A query built
from filters on each call (Ask's search, the Activity list) is built inside that part, never in
the caller. The reports: budget (the month summary), report (the monthly report), trends,
forecast, alerts (the transaction scans behind alerts and the weekly digest), taxes, ask, funds
(fund spending), recurring (bills and paychecks), mortgage (spotting payments), home (the home
summary), calendar, debt, investments, rules (rule counts, previews and suggestions) and
activity (the transaction list). A read of one table used by only one report can stay in
that report; once a second module needs it, it moves to its area's `read` part. In
`server/src`, there is no SQL outside `src/db/` (the offline scripts in `server/scripts/` open the
database themselves). `createData(db)` builds every area and the reports, plus `transaction()`
and `snapshot()`; its type is `Data`. Domain functions, routes and jobs take these parts (a
parameter named `data`), never the database itself. Only the composition root (`app.ts`,
`index.ts`), the tests and `scripts/demo-data.js` turn a database into its parts, with
`dataFor(db)`, which makes them once per database so every caller shares them. Don't add SQL outside
`src/db/`: ESLint refuses `db.prepare()` and `db.exec()` anywhere else in `server/src` (tests and
`server/scripts/` are allowed). Backups copy the database with `snapshot()` from `connection.ts`.

The schema lives in `server/src/db/migrations/` as numbered SQL files. On every start
`openDatabase()` runs the files after the newest one the database has recorded, in order, then
makes the `transaction_lines` view again and adds the default rows.

- **A change to the schema is a new file at the end:** the next number, four digits, and a short
  name in lower case with underscores, like `0002_add_goal_notes.sql`. A new table, index or
  column, a constraint, a rename, a backfill: all the same way. Numbers run 1, 2, 3 with no gaps;
  if another branch took your number first, take the next one.
- **Never edit, rename or delete a file that has shipped.** Each database records a checksum
  (sha256) of every file it ran in `schema_migrations`, and the server refuses to start if a file it
  ran has changed. To change something a file did, write a new file. `0001_baseline.sql` is also
  pinned by a test.
- Each file runs in one transaction with foreign keys off, and is undone completely if any
  statement fails or if it leaves a row pointing at one that isn't there (links already broken
  before it ran don't count). Then the server doesn't start, and the database stays as it was.
  So a file must not `BEGIN`, `COMMIT`, `END` or `ROLLBACK` itself (it is refused; a stray `END`
  stops the start with a note that the file may be partly applied, so restore the backup), and
  `PRAGMA foreign_keys` in a file does nothing. Don't change `PRAGMA user_version` either: it stays
  at 1, the count the old code kept, so an older release still opens the database.
- A new column: `ALTER TABLE goals ADD COLUMN note TEXT;`. A new `NOT NULL` column needs a
  `DEFAULT`.
- Changing a column or a constraint needs the table rebuilt, which SQLite does like this, in the
  file:

  ```sql
  DROP VIEW IF EXISTS transaction_lines;  -- only if the view reads this table; it is made again after
  CREATE TABLE goals_new (
    -- the whole new definition: every column, with the change
  );
  INSERT INTO goals_new (id, name, ...) SELECT id, name, ... FROM goals;  -- name the columns
  DROP TABLE goals;
  ALTER TABLE goals_new RENAME TO goals;
  CREATE INDEX ...;  -- every index the table had (see sqlite_master), made again
  ```

  Foreign keys are off while it runs, so dropping the old table deletes nothing that points at it.
- A database made before the SQL files (no `schema_migrations` table) is first upgraded the old
  way by `legacy.ts`, then checked against what `0001_baseline.sql` makes (tables, columns, keys,
  indexes and triggers; comments, spacing and column order don't count), and only then is 0001
  recorded for it, without running. If they differ, the server says how and doesn't start.
- `server/test/db/fixtures/schema-snapshot.json` records the schema a database ends up with. A
  schema change updates it in the same PR; any other change must leave it alone. The snapshot
  test checks a new database and an upgraded old one against it.

## Before you open a pull request

```sh
cd server && npm test && npm run lint && npm run format:check
cd web && npm test && npm run lint && npm run format:check && npm run build
```

`npm run format` in either folder fixes formatting (Prettier, settings in `.prettierrc.json`).

- Add or update tests in `server/test/` for server changes, and in `web/test/` (Vitest) for app logic.
- Keep the app working on a phone: check new screens at iPhone size, in light and dark.
- Update the docs if you change setup or a setting, and add a line under **Unreleased** in
  [CHANGELOG.md](CHANGELOG.md).
- Never commit `.env`, a database, backups or real financial data.

CI runs the server tests on Node 22, 24 and 26, checks types, builds the web app, and builds and starts the
Docker image on every pull request.

## Releases

Maintainers release by:

1. Moving the **Unreleased** notes in `CHANGELOG.md` under a new version heading, following
   [semantic versioning](https://semver.org): a patch (1.0.1) for fixes, a minor (1.1.0)
   for new features, a major (2.0.0) when updating needs a step from the user.
2. Setting that version in `server/package.json` and `web/package.json`
   (`npm version 1.1.0 --no-git-tag-version` in each folder).
3. Merging that to `main`, then tagging it: `git tag v1.1.0 && git push origin v1.1.0`.

The tag starts the release workflow, which checks the version matches, publishes the
Docker image to `ghcr.io/logan-dabney/budgeting-app` (tags `1.1.0`, `1.1`, `1` and
`latest`), and creates the GitHub release from the changelog.

By contributing you agree your contribution is licensed under the [MIT License](LICENSE).
