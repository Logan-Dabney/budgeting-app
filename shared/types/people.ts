// Who may use the app (Settings > People). Shared by the server and the web app. Types only, no
// values: import them with `import type`.

/** The owner runs the server; members share the same money. */
export type PersonRole = 'owner' | 'member';

/** GET /api/people is a list of these, the owner first. */
export type Person = {
  id: number;
  name: string;
  role: PersonRole;
  /** UTC, as SQLite writes it. */
  created_at: string;
};
