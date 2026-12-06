// The server's own answers: health and info. Shared by the server and the web app. Types only, no values: import
// them with `import type`, so neither app needs this folder when it runs.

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
};
