# Notes for Claude

Read CONTRIBUTING.md before changing code. In particular:

- **Shared helpers live in their domain's utility file** (see "Where shared code lives" in
  CONTRIBUTING.md). Paths are under `server/src/` and `web/src/`: dates and time zones in
  `utils/dates.ts` (both), money in `utils/money.ts` (server) or `utils/format.ts` (web), numbers
  in `utils/numbers.ts` (server), fixed values in `config/constants.ts` (server) or `constants.ts`
  (web), and so on. Before adding a helper, search for an existing one. Never
  copy one into a screen, route or module. Generic helpers (math, money and date formatting, value
  checks, strings) always live in the utility file, even with one caller; only logic specific to
  one area stays in its file.
- Errors on the server: `badRequest`, `notFound` or `HttpError` from `server/src/utils/http-errors.ts`.
- TypeScript: new files are `.ts`/`.tsx`, erasable syntax only (no `enum`), imports name the
  file with its extension, types both apps use go in `shared/types/<area>.ts` (types only, `import type`).
  See "TypeScript" in CONTRIBUTING.md.
- Server design and names: follow "Stores, services and names" in CONTRIBUTING.md. One store
  class per table in `db/stores/` with `IReadonly<X>Store` and `I<X>Store` in `db/interfaces/`;
  joins in read-only `db/reports/`; services as classes in `domains/<area>/`; clients in
  `clients/<service>/`; interfaces (contracts) start with `I`, data shapes are `type`s; verb-first method names (`getBudgetSettings`);
  named SQL values (`:name`) for two or more values; no pass-through methods; stores and services
  built once in `wiring.ts` and handed in; no demo values outside `domains/demo/`.
- Schema changes: a new numbered SQL file at the end of `server/src/db/migrations/` (next number, e.g.
  `0002_add_goal_notes.sql`), plus `server/test/db/fixtures/schema-snapshot.json`. Never edit, rename
  or delete a file that has shipped, and never change `server/src/db/legacy.ts`.
- Before pushing: `npm test`, `npm run lint` (includes the type check) and `npm run format:check` in `server/` and `web/`.
