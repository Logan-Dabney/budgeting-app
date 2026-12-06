# Notes for Claude

Read CONTRIBUTING.md before changing code. In particular:

- **Shared helpers live in their domain's utility file** (see "Where shared code lives" in
  CONTRIBUTING.md): dates and time zones in `dates.js`, money in `money.js` (server) or
  `format.js` (web), fixed values in `constants.js`, and so on. Before adding a helper, search for
  an existing one. Never copy one into a screen, route or module. When a second file needs a
  file-local helper, move it to the utility file.
- Errors on the server: `badRequest`, `notFound` or `HttpError` from `server/src/errors.js`.
- Schema changes: `SCHEMA`, `ADDED_COLUMNS` or a new entry at the end of `MIGRATIONS` in `server/src/db.js`.
- Before pushing: `npm test`, `npm run lint` and `npm run format:check` in `server/` and `web/`.
