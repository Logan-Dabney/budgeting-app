# Notes for Claude

Read CONTRIBUTING.md before changing code. In particular:

- **Shared helpers live in their domain's utility file** (see "Where shared code lives" in
  CONTRIBUTING.md): dates and time zones in `dates.js`, money in `money.js` (server) or
  `format.js` (web), fixed values in `constants.js`, and so on. Before adding a helper, search for
  an existing one. Never copy one into a screen, route or module. When a second file needs a
  file-local helper, move it to the utility file.
- Errors on the server: `badRequest`, `notFound` or `HttpError` from `server/src/errors.js`.
- TypeScript: new files are `.ts`/`.tsx`, erasable syntax only (no `enum`), imports name the
  file with its extension, types both apps use go in `shared/types.ts` (types only, `import type`).
  See "TypeScript" in CONTRIBUTING.md.
- Schema changes: `SCHEMA` (`server/src/db/schema.ts`), `ADDED_COLUMNS` or a new entry at the end of
  `MIGRATIONS` (`server/src/db/migrations.ts`), plus `server/test/fixtures/schema-snapshot.json`.
- Before pushing: `npm test`, `npm run lint` (includes the type check) and `npm run format:check` in `server/` and `web/`.
