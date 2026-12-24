// The server's own answers: health and info. Shared by the server and the web app. Types only, no values: import
// them with `import type`, so neither app needs this folder when it runs.
import type { Person } from './people.ts';

// GET /api/health (no sign-in needed).
export type Health = {
  ok: boolean;
  demo: boolean;
  // Only in demo mode with the built-in passcode, for the lock screen.
  demoPasscode?: string;
};

// GET /api/info (signed in).
export type ServerInfo = {
  version: string;
  plaidEnv: string;
  demo: boolean;
  timezone: string;
  today: string;
  /** Who is signed in. */
  person: Pick<Person, 'id' | 'name' | 'role'>;
  /** Everyone who uses the app, the owner first. */
  people: Pick<Person, 'id' | 'name'>[];
};

// GET /api/passkey/status, before signing in, so it never says who uses the app.
export type SignInStatus = {
  /** Someone has Face ID set up. */
  enabled: boolean;
  /** There is more than one person, so a passcode needs a name with it. */
  askName: boolean;
};
