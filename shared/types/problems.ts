// Recent problems (Settings > Recent problems): errors and warnings from the server's log. Shared
// by the server and the web app. Types only, no values: import them with `import type`.

/** One problem, with every time it came up counted together. */
export type RecentProblem = {
  level: 'error' | 'warning';
  message: string;
  /** How often it came up, at least. */
  count: number;
  /** When it first came up, as far back as the log goes. UTC, as an ISO date and time. */
  firstAt: string;
  lastAt: string;
};

// GET /api/problems, the newest first.
export type RecentProblems = { problems: RecentProblem[] };
