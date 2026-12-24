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
server/src/wiring.ts builds the stores, the clients and the services, once (see "Stores, services and names")
server/src/app.ts    builds the Express app: middleware, then the api/ routes
server/src/config/  settings from the environment (config.ts), the ones the app may change (app-config.ts), fixed values (constants.ts),
                 the limit parsers (limits.ts) and the version (version.ts)
server/src/api/     one express.Router per area. A route reads and checks the request, calls a service
                 (or a read-only store for a plain read)
                 and sends the result
                 api/auth.ts: sign-in and Face ID routes, and the passcode asked for again before
                 sensitive settings are saved (api/config.ts)
server/src/api/middleware/  what runs around the routes: auth.ts (the Authorization header,
                 the session check, the owner check), errors.ts (the error handler),
                 headers.ts (the security headers)
server/src/domains/ the logic, one folder per area (accounts/, transactions/, budget/, funds/,
                 planning/, insights/, home/, taxes/, export/, alerts/, ask/, auth/, identity/, household/, backup/, config/, logging/, demo/);
                 plain values in and out, no Express objects
server/src/clients/ the outside services' libraries, wrapped, one folder each (plaid/, simplefin/, web-push/,
                 rentcast/, anthropic/): <name>-client.ts builds the client, and
                 interfaces/<name>-client.ts holds the narrow interface it fills (IPlaidClient,
                 IPushClient, IRentCastClient, IClaudeClient) and its types; built in wiring.ts
server/src/db/      all SQL (see "Changing the database")
server/src/jobs/    scheduler.ts: what runs after each sync and on a timer
server/src/utils/   helpers every area uses: dates, money, numbers, values of unknown type, encryption, HTTP errors
server/test/     node:test tests, no network or keys needed, in the same folders as src/
                 (test/api/, test/domains/, test/db/, test/clients/)
server/scripts/  demo data, backups, key generation, token recovery
web/src/         React app (see "The web app's layout" below)
shared/types/    TypeScript types the server and the web app both use, one file per area (types only)
docs/            setup guides and reference
```

### Which folder may import which

ESLint checks these (`npm run lint`), one block per folder in `server/eslint.config.js`. Importing
only types (`import type`) is always allowed, so any folder may name a type from a client's `interfaces/` or `types/`,
`db/` (a store's interfaces, row types) or `shared/types/`.

| Folder           | May import                                                                 | Never                                                |
| ---------------- | -------------------------------------------------------------------------- | ---------------------------------------------------- |
| `api/`           | domains, utils, config, `api/middleware/`; the database parts it is handed | clients, jobs, another route file, the database code |
| `domains/<area>` | other areas, clients, utils, config; the database parts it is handed       | api, jobs, Express, the database code                |
| `clients/`       | utils, config, the outside service's own library                           | api, domains, db, jobs                               |
| `jobs/`          | domains, utils, config; the database parts it is handed                    | api, clients, the database code                      |
| `db/`            | utils, config                                                              | api, domains, clients, jobs                          |
| `config/`        | utils                                                                      | everything else in the app                           |
| `utils/`         | nothing else in the app                                                    |                                                      |

Only `clients/` imports an outside service's library (Plaid, web-push, the Anthropic SDK).
`index.ts`, `app.ts` and `wiring.ts` (see "Stores, services and names") are
where everything is built and handed in, so they may import anything. No file in `server/src` may import a file that imports it back, directly or through
others (`import-x/no-cycle`; type-only imports don't count). When a rule gets in the way, move
the code to the folder it belongs in rather than turning the rule off.

### The web app's layout

```
web/src/main.tsx  starts the app (index.html loads it); App.tsx: the tabs, sign-in and locking
web/src/styles.css
web/src/api/        talking to the server: client.ts (api(), the session token), auth.ts (signing
                 in), faceid.ts, receipts.ts, push.ts, files.ts (downloading a file)
web/src/screens/    one file per screen
web/src/components/ shared UI pieces, one per file (Sheet.tsx, Section.tsx, MonthPicker.tsx,
                 LineChart.tsx, ErrorNote.tsx, ...) and the sheets (GoalSheet.tsx, ...); the ones
                 that save something call api/ themselves (AlertsBell, BulkEditSheet, DebtTermsSheet,
                 FundsCard, OwedCard, OwedEditor, SplitEditor, ...)
web/src/hooks/      React hooks, one per file (useApi.ts, useError.ts)
web/src/types/      shapes of what the server sends that more than one screen uses, one file per
                 area (accounts.ts), types only; shapes the server uses too go in shared/types/
web/src/utils/      helpers with no app imports: dates.ts, errors.ts, files.ts (share or save a file), format.ts (money, counts with their word, lists of names), storage.ts
web/src/constants.ts  fixed values and lists
web/test/        Vitest tests, in the same folders as src/
```

ESLint checks which web folder may import which (`npm run lint` in `web/`, one block per folder in
`web/eslint.config.js`). As on the server, importing only types (`import type`) is always allowed.

| Folder         | May import                                                                              | Never                                                                                                                       |
| -------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `screens/`     | components, hooks, api, utils, `constants.ts`, other screens (Insights shows its views) | `App.tsx`                                                                                                                   |
| `components/`  | other components, hooks, utils, `constants.ts`                                          | screens, `App.tsx`, api (except the sheets that save something: `AlertsBell`, `BulkEditSheet`, `DebtTermsSheet`, `FundsCard`, `OwedCard`, `OwedEditor`, `OwedPartDetail`, `PaybackSection`, `SplitEditor`) |
| `hooks/`       | api, utils, `constants.ts`                                                              | screens, components, `App.tsx`                                                                                              |
| `api/`         | utils, `constants.ts`                                                                   | screens, components, hooks, `App.tsx`                                                                                       |
| `utils/`       | other files in `utils/`                                                                 | everything else in the app                                                                                                  |
| `constants.ts` | nothing in the app                                                                      |                                                                                                                             |

`main.tsx` and `App.tsx` put the app together, so they may import anything. A new component that
saves something goes in `SAVING_COMPONENTS` in `web/eslint.config.js`.

### Where shared code lives

A helper that more than one file uses goes in the utility file for its domain, never in a
screen, route or feature module that happens to need it first. Check these before writing a
new one, and don't keep a local copy of one that exists:

| Domain                       | Server                            | Web app                                                                               |
| ---------------------------- | --------------------------------- | ------------------------------------------------------------------------------------- |
| Dates, months, time zones    | `server/src/utils/dates.ts` (see "What day it is") | `web/src/utils/dates.ts`                                                              |
| Money (rounding, formatting) | `server/src/utils/money.ts`       | `web/src/utils/format.ts`                                                             |
| Counts with their word       |                                   | `web/src/utils/format.ts` (`plural`)                                                  |
| Numbers (percent, median)    | `server/src/utils/numbers.ts`     |                                                                                       |
| Fixed values and lists       | `server/src/config/constants.ts`  | `web/src/constants.ts`                                                                |
| Values of unknown type, words in text | `server/src/utils/values.ts` |                                                                                       |
| CSV files                    | `server/src/utils/csv.ts`         |                                                                                       |
| Errors                       | `server/src/utils/http-errors.ts` | `web/src/utils/errors.ts`                                                             |
| Talking to the server        |                                   | `web/src/api/client.ts` (token and `api()` only); one file per area in `web/src/api/` |
| React hooks                  |                                   | `web/src/hooks/`, one file per hook                                                   |
| Browser storage              |                                   | `web/src/utils/storage.ts`                                                            |
| Shared UI pieces             |                                   | `web/src/components/`, one file per piece                                             |

Generic helpers (number math and rounding, money and date formatting, checks on values of unknown
type, string helpers) always live in the utility file, even when one file uses them. Only logic
specific to one area (its validation, its rules, guards over its own constant lists) stays in
that area's file. Where two helpers differ (one keeps the sign, one drops it), keep both, with
names that say the difference (`formatMoneyWhole`, `formatMoneyWholeAbs`).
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
- Import types with `import type`. Types used by both apps go in `shared/types/`, one file per area
  (`categories.ts`, `funds.ts`, `server.ts`), and nothing
  in `shared/` may hold a value, so neither app needs that folder when it runs.
- `npm run typecheck` (also part of `npm run lint`) checks types with `tsconfig.json`. Types are
  never checked at run time, so request bodies keep their checks.
- The server's check is strict (`"strict": true`): no implicit `any`, and a value that may be
  `null` or `undefined` is checked before use. Read parsed JSON and caught errors as `unknown`
  and narrow them (`errorMessage(err)` for a caught error's message). JSON this server wrote
  itself (a saved setting) may be typed straight to its shape.
- The web app's type check is strict (`"strict": true`). Type a `catch` value as `unknown`. A screen keeps
  the error it shows with `const [error, setError] = useError()` (`hooks/useError.ts`), whose `setError`
  takes the caught value as it is; elsewhere use `toError(err)` from `utils/errors.ts`, or check it
  with `instanceof ApiError`.

## Stores, services and names

This is the design of the server. Every area follows it.

### The layers

| Layer    | Folder                          | What it is                                                                                         | Built by             |
| -------- | ------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------- |
| Stores   | `server/src/db/stores/`         | One class per table: every read and write of that table, and nothing else                          | `buildStores(db)`    |
| Reports  | `server/src/db/reports/`        | One read-only class per feature for queries that join tables                                       | `buildStores(db)`    |
| Clients  | `server/src/clients/<service>/` | The wrapper around one outside service's library (Plaid, SimpleFIN, web push, RentCast, Claude)               | `buildClients(getConfig)` |
| Services | `server/src/domains/<area>/`    | Classes that hold the rules: they check, decide and write through stores and clients               | `buildServices(...)` |
| Routes   | `server/src/api/`               | Read and check the request, call one service method or one read-only store method, send the result | `app.ts`             |

The stores, reports, clients and services are built once, when the server starts, in
`server/src/wiring.ts`:

- `buildLogService(databasePath, getSecrets)` builds the log (`logService`), before the database is
  opened, so a failure to open it is logged.
- `buildStores(db)` takes the connection `openDatabase` returned and builds one `Database` over it,
  every store and report once, the `transactionRunner`, and `snapshot` (the backup copy). Its
  result is typed `Stores`: `stores.alerts`, `stores.settings.budget`, `stores.reports.taxes` and
  so on.
- `buildConfigService(stores, env)` builds the settings in effect: the ones saved in the app over
  `.env`. They can change while the server runs, so what is built once is handed `getConfig` (or a
  getter for the one value or client it needs, like `getPlaidClient`) and asks each
  time, rather than keeping a copy.
- `buildClients(getConfig)` builds the outside services' clients (`Clients`): web push, and
  getters for Plaid (offline without its keys), Claude and RentCast (`null` without theirs).
- `buildServices(stores, clients, getConfig, logService)` builds every service (`Services`), each handed the
  stores, clients and other services it uses. Its last argument is the clock the date service reads;
  only the tests set it.

`index.ts` calls all of them with the real database and settings, then hands the stores and
services to `createApp` and the jobs. The tests build the same way through `server/test/wiring.ts`:
`buildTestWiring(db)` (the stores and services, with fakes for the clients, ready for
`createApp`), and `buildStores` alone for the store tests in `test/db/`. `scripts/demo-data.js`
calls all but `buildConfigService`. Nothing else builds a store or a service (`openDatabase` builds only the two
its default rows need, for that step). Each class gets only the stores, clients and services it
uses, through its constructor, and never the database or a bag of everything. ESLint refuses
`createData`, `dataFor` and a `Data` type, the bag of every store that came before.

A route function gets the same treatment: exactly the parts it uses, each named and typed, and
never the `stores` bag or one context object shared by every route. `app.ts` builds each route's
argument itself from the stores and services:
`categoriesRoutes({ categoryService, ruleService, readonlyCategoryStore: stores.categories, dateService })`.
A route that only reads a table names the read-only store it reads (`readonlyCategoryStore`).
A new route also goes on one of the two lists in `test/api/people.test.ts`: only the owner may use it (put
`requireOwner` in front of it), or members may too.

The services, by folder under `domains/`: `dates/` (`DateService`, see "What day it is"); `alerts/` (`PushService`,
`AlertService`); `transactions/` (`RuleService`, `CategoryService`, `TransactionService`,
`SplitService`, `PaybackService` for money you're owed back, `ReceiptService`, `PendingChargeService` for what you set on a charge before it posted, `ImportService` for bank files); `funds/` (`FundService`, `GoalService`); `budget/`
(`BudgetService`, `AllocationService` for month end, `BudgetSettingsService`); `accounts/`
(`SyncService`, `SimplefinSyncService` for the connection that goes through SimpleFIN and `SimplefinAccountService` for what each of its accounts is, `HistoryLoadService` for banks whose past transactions are still coming in, `LinkService`, `ManualAccountService`, `MortgageService`, `InvestmentService`);
`home/` (`HomeValueService`); `planning/` (`RecurringService`, `ForecastService`,
`CalendarService`, `DebtService`, `MortgagePayoffService`, `RetirementService`); `insights/`
(`NetWorthService`, `MonthlyReportService`, `YearReviewService`, `TrendService`); `taxes/` (`TaxService`); `export/` (`ExportService`: the CSV and JSON export); `ask/`
(`AskService`, off without `ANTHROPIC_API_KEY`); `backup/` (`BackupService`); `config/` (`ConfigService`: settings saved in the app, over `.env`); `auth/`
(`PasskeyService`: sessions and Face ID); `identity/` (`IdentityService`: people and their passcodes, and the count of wrong ones); `household/` (`HouseholdService`: whose each account is and who sees it; `AccessService`: whether a person may see what an id is of; `SharedCostService`: who owes whom for a charge); `logging/` (`LogService`); and `demo/` (`DemoService`). One `SyncService` serves
the routes, linking and the auto-sync timer, so a sync already running for a connection is waited
for, not repeated. Pure helpers (`detectRecurring`, `amortize`, `taxCsv`, `encryptBackup` and the
like) stay plain exported functions next to their service.

### File and type names

Files are lower case with dashes, named after what they hold. Types and classes are PascalCase.
A contract that code implements and depends on (a store, report, service or client) is an
`interface` whose name starts with `I`. A plain data shape (a row, an option bag, a result) is a
`type` with no prefix: `type HomeEstimate = { value: number; ... }`.

| What                    | File                                         | Name                                                                                                                         |
| ----------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| A store                 | `db/stores/alert-store.ts`                   | `class AlertStore implements IAlertStore`                                                                                    |
| Its interfaces          | `db/interfaces/alert-store.ts`               | `IReadonlyAlertStore` (reads) and `IAlertStore extends IReadonlyAlertStore` (adds writes), together                          |
| Its row types           | `db/types/alert.ts`                          | `type AlertRow = { ... }`: plain shapes of what its queries return, columns as SQLite names them. Not classes, no methods    |
| A report                | `db/reports/tax-report.ts`                   | `class TaxReport implements IReadonlyTaxReport`                                                                              |
| A report's interface    | `db/interfaces/tax-report.ts`                | `IReadonlyTaxReport` (reports never write, so there is no write interface)                                                   |
| Transactions            | `db/interfaces/transaction-runner.ts`        | `ITransactionRunner { runInTransaction<T>(fn: () => T): T }`                                                                 |
| A service               | `domains/alerts/alert-service.ts`            | `class AlertService implements IAlertService`                                                                                |
| Its interfaces          | `domains/alerts/interfaces/alert-service.ts` | `IReadonlyAlertService` and `IAlertService extends IReadonlyAlertService`                                                    |
| Its data shapes         | `domains/alerts/types/alert.ts`              | `type AlertCandidate = { ... }`: what the service takes and returns. Types only, imported with `import type`                 |
| A client                | `clients/plaid/plaid-client.ts`              | `createPlaidClient(config): IPlaidClient` (clients stay builder functions: each wraps a library and has no stores to inject) |
| Its interfaces          | `clients/plaid/interfaces/plaid-client.ts`   | `IPlaidClient`: interfaces only                                                                                              |
| Its data shapes         | `clients/plaid/types/plaid-client.ts`        | `type LinkTokenOptions = { ... }`, the SDK stand-in type and Plaid's raw error. Types only, imported with `import type`     |

- Store and service names are singular and name the table or subject: `TransactionStore`,
  `CategoryStore`, `SettingStore`, `AccountService`. A table that is always written together with
  another may share its store, and so may one with a single row per transaction and no id of its
  own (your notes, your tax tags); say so in the store's first comment.
- A store or service that only reads, or only writes, has one interface, not a pair.
- Read-only interfaces start with `IReadonly`. There is no `IWrite...`: the write interface is
  the full one.
- Fixed sets of values are a string union with a constant list beside it in
  `config/constants.ts`: `export const ACCOUNT_TYPES = ['depository', 'credit', ...] as const;`
  and `type AccountType = (typeof ACCOUNT_TYPES)[number];`. Never `enum` (see "TypeScript").
  Type the row field as that union (`kind: AlertKind`, not `kind: string`), so a misspelt value
  fails the type check. A value only one statement uses, inside its SQL, can stay a literal.
- Keys in the settings table are named once, in `SETTING_KEYS` in `config/constants.ts` (budget
  settings use the keys of `SETTING_DEFAULTS`), so two stores never share a key by accident.
- Types the web app also uses go in `shared/types/<area>.ts`, one file per area, the same way
  `db/types/` has one file per table.
- A service's interface file (`domains/<area>/interfaces/<x>-service.ts`) holds only its
  interfaces. The shapes they take and return (`export type ...`) go in
  `domains/<area>/types/<x>.ts`, one file per service or subject, the way `db/types/` does it,
  and are imported with `import type`. A shape that already exists (a row type in `db/types/`, a
  client's type, a type in `shared/types/`) is used, or built on (`Omit<AlertRow, 'read'> & ...`),
  never copied.

### Names of what is handed in

Every store, report, client and service a class or a route is given is named for what it is,
the same way everywhere: in constructor options, in private fields (with `#`), in a route's
parameters, and in the keys of `buildServices`' result.

| It is                                           | Name                | Example                                                 |
| ----------------------------------------------- | ------------------- | ------------------------------------------------------- |
| A service (`IBudgetService`, `IReadonly...`)    | `<x>Service`        | `budgetService`, `#budgetService`                       |
| A store it may write to (`IBudgetStore`)        | `<x>Store`          | `alertStore`, `#alertStore`                             |
| A read-only store (`IReadonlyTransactionStore`) | `readonly<X>Store`  | `readonlyTransactionStore`, `#readonlyTransactionStore` |
| A report (`IReadonlyBudgetReport`)              | `<x>Report`         | `budgetReport`, `#budgetReport`                         |
| A client (`IPushClient`)                        | `<x>Client`         | `pushClient`, `#pushClient`                             |
| The `ITransactionRunner`                        | `transactionRunner` | `#transactionRunner`                                    |

`<x>` is the interface's name without `I`, `IReadonly` and the kind: `IVapidKeyStore` is
`vapidKeyStore`, never `vapidKeys` or `store`. The name follows the type it is given as, so a
service that only reads transactions takes `readonlyTransactionStore` even though
`stores.transactions` can write. `buildStores(db)` and `buildClients(getConfig)` keep their short
keys (`stores.alerts`, `clients.push`); each place that hands one on names it by kind
(`alertStore: stores.alerts`). Settings and plain values (`vapidConfig`) keep their
own names.

### What day it is

`DateService` (`domains/dates/`) is the one place the server asks what day or time it is, so every
"today" is in the owner's time zone (`TIMEZONE`, or what was saved over it in Settings).

- Anything that needs now, today, this month or the time zone is handed `dateService`: routes, jobs
  and services. A month in a request is read with `dateService.parseMonthParam`.
- A service method that works something out as of a day takes that day (`today: string`), always
  required, never with a default. The route or job asks `dateService` and passes it on, so one
  request or job works with one day even across midnight.
- `utils/dates.ts` holds plain helpers on dates they are given (`addDays`, `monthBounds`). None of
  them reads the clock.
- `utcToday(now)` is only for days an outside service counts in UTC (SimpleFIN).
- A timer that only measures how long ago something was (the passcode lockout) may use `Date.now`,
  and the log stamps its own lines.
- Tests set the clock once: `buildTestWiring(db, { now: () => new Date('2026-12-04T12:00:00Z') })`.

### Methods

- **Verb first, then what it is about**: `getMonthBudgetAmount`, `getUnreadAlertCount`,
  `getBudgetSettings`, `markAllAlertsRead`, `deleteAllAlerts`. Never a bare noun (`amount`,
  `latest`, `all`). This covers stores, reports, services and anything a module exports.
- The verbs: reads are `get` (one row or a list), `count` and `has`; writes are `insert`,
  `update`, `upsert`, `delete`, `set` (a single value) and a plain verb for a named action
  (`markAllAlertsRead`, `recordNetWorth`).
- **One method with an argument, not near-copies**: `getCategoryByName('Groceries')`, not
  `groceries()`; `getAccountsOfType('depository')`, not one query per type.
- **Sort order**: if callers need more than one order, it is an argument
  (`getRules({ order: 'newest' })`). If they all use the same one, the order goes in the name
  (`getRulesNewestFirst`).
- **No forwards**: a service method exists only when it checks or decides something. A plain
  list or get goes straight from the route to a read-only store (`IReadonlyReceiptStore`), with no
  service method in between. A write always goes through the service that owns the table, even a
  plain one (`markAllAlertsRead`), because routes never get a store they can write to.

### Writing a store

```ts
import { BaseStore } from './base-store.ts';
import type { IAlertStore } from '../interfaces/alert-store.ts';
import type { AlertRow, NewAlert } from '../types/alert.ts';

/** The alerts table. */
export class AlertStore extends BaseStore implements IAlertStore {
  // Each statement is prepared once, when the store is built, and says on the call what values
  // it takes and what row it returns. The field's type follows from it.
  #unread = this.db.prepare<[], AlertRow>('SELECT * FROM alerts WHERE read = 0 ORDER BY created_at DESC');
  #withKey = this.db.prepare<[key: string], AlertRow>('SELECT * FROM alerts WHERE key = ?');
  #insert = this.db.prepare<Pick<NewAlert, 'key' | 'kind' | 'title' | 'body'>>(
    'INSERT OR IGNORE INTO alerts (key, kind, title, body) VALUES (:key, :kind, :title, :body)',
  );

  getUnreadAlerts(): AlertRow[] {
    return this.#unread.all();
  }

  getAlertWithKey(key: string): AlertRow | undefined {
    return this.#withKey.get(key);
  }

  insertAlert(alert: NewAlert): void {
    this.#insert.run({ key: alert.key, kind: alert.kind, title: alert.title, body: alert.body });
  }
}
```

- A store holds every statement for its table and no statement for another table's rows. A
  write whose SQL also reads a second table (an `INSERT ... SELECT`) lives in the store of the
  table it writes.
- A read of one table goes in that table's store, even when only one feature uses it. A query that
  joins tables goes in a report, named for the feature (`TaxReport`). Reports never write.
- Stores extend `BaseStore` (`db/stores/base-store.ts`) and reports extend `BaseReport`
  (`db/reports/base-report.ts`). Both keep the `Database` (`db/database.ts`) as `this.db`; they never see node:sqlite's connection. `this.db.prepare<V, R>(sql)` returns a
  `Statement<V, R>` (`db/statement.ts`), as a field, or in a method for SQL built per call
  (`this.db.prepare<typeof values, Row>(sql)`). `V` is a tuple
  for `?` values (`[id: number]`, `[]` for none) or an object type for named values; `R` is the
  row a read returns, left out for a write. A row that is one number is still a row:
  `prepare<[], { n: number }>`, then `.getOrThrow().n` for SQL that always returns a row: an aggregate with no
  `GROUP BY` (`COUNT(*)`, `SUM`, `MAX`) or `INSERT ... RETURNING`; `.get()` (`R | undefined`) for anything else.
- Fields are private (`#name`). No constructor parameter properties (`constructor(private db)`):
  Node can't run them.
- Never take a method off a store or service into a variable (`const get = store.getAlerts`): it
  loses `this`. Call it on the object.

### SQL values

- A statement with two or more values uses named values: `:categoryId` in the SQL and
  `{ categoryId }` in the call. A statement with one value may keep `?`. Both are bound by
  SQLite, never read as SQL; names stop two values swapping places.
- One prefix only, `:`, and the object's keys are exactly the names in the SQL, with no `:` in
  the key.
- Every value must be in the object. Node throws on a name the SQL doesn't have, and on
  `undefined`, but a key that is simply left out binds `NULL` without a word. The statement's
  `V` type catches a left-out key at the type check; a value typed `any` still slips past it, so
  every write that moves to named values also gets a test that reads back what it stored.
- Copy exactly the named keys into the object (`{ key: alert.key, ... }`) rather than passing a
  caller's object straight through: a caller's object can carry extra keys, and Node throws on
  those.

### Transactions

- There is one database connection per process. `buildStores(db)` builds every store and the
  `ITransactionRunner` over it (`transactionRunner`, a `TransactionRunner` from
  `db/transaction-runner.ts`).
- A service that writes to more than one store gets the `ITransactionRunner` and wraps those
  writes in `runInTransaction(() => { ... })`.
- The function passed in is synchronous. A write after an `await` would run outside the
  transaction. Calls to outside services (Plaid, RentCast) happen before the transaction starts.

### Logging

The server logs through the log service (`domains/logging/`), handed in as `logService`: ESLint
refuses `console` in `server/src`. `logError` and `logWarning` also go to a file; `logInfo` is for
the console only.

- **Never log a secret, a balance, a transaction or a question to Ask**, and never put an outside
  library's error object in a message. The service blanks the secrets it knows, as a second guard: a
  new secret setting goes in `getConfigSecrets` (`config/config.ts`) too.
- Pass the error (`logError('Backup failed', err)`) when its cause isn't known, so its stack is kept.
  A failure the code expects goes in the message alone.
- Log a failure once, where it is handled. An error that is thrown on is logged by the error handler
  (`api/middleware/errors.ts`) or by the job that ran it (`index.ts`). To throw a clearer 5xx, give
  it the first error as `cause`, which the handler logs.
- Text from outside (a request, SimpleFIN's own words) stays out of the file: anyone could fill it.
- A message is the same each time its problem is: no time, count or id made up for the call, so a
  repeat is recognized.
- Tests use `fakeLog()` (`test/fakes.ts`), which `buildTestWiring` hands in.

### Demo mode

Demo mode is a seeding step (`domains/demo/`) plus the offline Plaid client: it never calls
Plaid, even when real Plaid keys are set. It writes with the ordinary store methods. Demo ids,
names and amounts live only in `domains/demo/` (and `server/scripts/demo-data.js`), never in a
store, report, client or another domain. A connection is synced, and removed at Plaid, only when
it has a stored token, and demo connections have none.

## Changing the database

`server/src/db/` holds the database code: one store per table and one read-only report per
feature (see "Stores, services and names"). This is how it works:

| File                               | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connection.ts`                    | Opening SQLite, `transaction()`, `changeSchema()` and `snapshot()` (backups)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `migrations/`                      | The schema as numbered SQL files: `0001_baseline.sql`, then one file per change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `migrate.ts`                       | Runs the files in `migrations/` that haven't run yet, and records them in `schema_migrations`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `legacy.ts`                        | Frozen: how databases made before the SQL files were upgraded. Never changed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `owed-sql.ts` | How much of an owed part, and of the money that pays it back, counts: shared by the view and the reports that read the tables themselves |
| `privacy-sql.ts` | Who may see an account, a transaction or a bank: for queries about one person's own lists |
| `schema.ts`                        | The views: the `shared_` ones (what everyone sees), `account_labels`, and `transaction_lines` over them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `index.ts`                         | `openDatabase()`: opens the database, brings it up to date and adds the default rows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `database.ts` | `Database`: what stores and reports get, one over the connection, built by `buildStores`; its `prepare` returns a typed `Statement` |
| `statement.ts` | `Statement<V, R>`: a prepared statement typed once with its values and row |
| `transaction-runner.ts` | `TransactionRunner`: `runInTransaction(fn)` over `transaction()`, built once by `buildStores` (`wiring.ts`) |
| `stores/`, `interfaces/`, `types/` | One store class per table, its interfaces and its row types: settings (`SettingStore`, with `BudgetSettingsStore`, `TaxSettingsStore`, `VapidKeyStore`, `BackupStatusStore` and `RetirementPlanStore` built on it, each limited to its own keys); alerts (`AlertStore`), push subscriptions (`PushSubscriptionStore`), daily net worth (`NetWorthSnapshotStore`), Face ID keys (`PasskeyStore`), sign-in sessions (`SessionStore`), who may use the app (`PersonStore`), categories (`CategoryStore`), auto-rules (`RuleStore`), month budgets (`MonthBudgetStore`), sinking funds (`FundStore`), fund contributions (`FundContributionStore`), month-end allocations (`AllocationStore`), goals (`GoalStore`), transactions with your notes and tax tags on them (`TransactionStore`), split parts (`TransactionSplitStore`), what paid back the parts others owe you (`PaybackStore`), receipt photos (`ReceiptStore`), bank connections (`LinkStore`), SimpleFIN's request count (`SimplefinLinkStore`) and accounts (`SimplefinAccountStore`) and its pending charges already posted (`SimplefinPendingPairStore`) and accounts waiting for an answer (`SimplefinHeldAccountStore`) and transactions that can come again under new ids (`SimplefinMovedTransactionStore`), accounts (`AccountStore`), holdings (`HoldingStore`), investment activity (`InvestmentActivityStore`), mortgage details (`MortgageDetailsStore`), payoff plans (`MortgagePlanStore`), home values (`HomeValueStore`), accounts a sync leaves out (`SkippedAccountStore`), RentCast requests (`RentcastUsageStore`) and service settings saved in the app (`AppConfigStore`) |
| `reports/` | One read-only report class per feature that reads across tables (`TaxReport implements IReadonlyTaxReport`), with its interface in `interfaces/` and the shapes it returns in `types/<feature>-report.ts` |

SQL for a table lives in its store, which prepares its statements once. Every write (insert,
update, delete) in `server/src` goes through the stores (`scripts/restore-tokens.js` still writes
tokens itself).

A feature that reads across tables (anything reading the `transaction_lines` view among them)
keeps its queries in a report, `reports/<feature>-report.ts`: read-only, prepared once, and
handed in by name (`budgetReport: stores.reports.budget`). A query built from
filters on each call (Ask's search, the Activity list) is built inside the report, with every
value bound by name, never in the caller. The reports: budget (the month summary), report (the monthly report), trends,
forecast, alerts (the transaction scans behind alerts and the weekly digest), taxes, ask, funds
(fund spending), recurring (bills and paychecks), mortgage (mortgages with their details, plans still owed, spotting payments), home (the home
summary and homes due a refresh), debt, investments, rules (the rules list and rule suggestions), activity (the
transaction list), transactions (one transaction with its category, and split parts), owed (parts of charges others owe you, and
what month end makes of them), access (whether
a person may see something, by id) and accounts
(accounts with their connection, accounts you entered with their mortgage and home details,
holdings with their account's name). A read of one table goes in that
table's store, never in a report. In
`server/src`, there is no SQL outside `src/db/` (the offline scripts in `server/scripts/` open the
database themselves). `buildStores(db)` in `wiring.ts` builds every store and report, the
`transactionRunner` and `snapshot` once; services, routes and jobs get the ones they use handed
in, never the database itself. Don't add SQL outside
`src/db/`: ESLint refuses `db.prepare()` and `db.exec()` anywhere else in `server/src` (tests and
`server/scripts/` are allowed). Backups copy the database with `snapshot()` from `connection.ts`.

**Private accounts.** An account with `private_from` set is seen only by who added it, and counts for nobody. So
anything everyone sees alike (budget, reports, alerts, suggestions, totals) reads the `shared_` views or
`transaction_lines`, never the `accounts`, `items`, `transactions`, `holdings` or `investment_transactions` tables. What
everyone saw before an account went private has `stays_shared` set: ask that, not the date, or an old charge the bank
sends late is shown to everyone. A list
of one person's own (Accounts, Activity, the export) takes a `viewerId` and uses `privacy-sql.ts`. A route with an id of
an account's names it for what it is (`:transactionId`, not `:id`) and calls `guardIds` (`api/middleware/access.ts`), and
an id in a body goes through `AccessService`: one the person may not see is answered as one that doesn't exist. Tests
hold you to it: `test/api/private-access.test.ts` compares every answer with and without private accounts, and
`test/db/private-data.test.ts` lists each query that reads the tables themselves.

The schema lives in `server/src/db/migrations/` as numbered SQL files. On every start
`openDatabase()` runs the files after the newest one the database has recorded, in order, then
makes the views again and adds the default rows. The views are dropped before each file runs, so a file can rebuild a
table they read.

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
