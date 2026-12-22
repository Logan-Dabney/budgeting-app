// Rows of the sessions table: sign-in sessions. Times are milliseconds since 1970.

/** A sessions row. */
export type SessionRow = {
  /** sha256 of the token, hex. The token itself is never stored. */
  token_hash: string;
  person_id: number;
  /** The Face ID key it was opened with; null for a passcode sign-in. */
  passkey_id: string | null;
  created_at: number;
  last_used_at: number;
  /** 1: a passcode sign-in the device keeps (longer limits). */
  lasting: number;
  /** Passcode sessions: which passcode signed in (an HMAC, see domains/auth/passkey-service.ts). */
  passcode_mark: string | null;
};

/** A new session: every column, with lasting 0 or 1. */
export type NewSession = SessionRow & { lasting: 0 | 1 };

/**
 * When sessions end. Ordinary sessions go when last used before idleBefore or
 * made before maxBefore; every session goes when last used before
 * lastingIdleBefore or made before lastingMaxBefore.
 */
export type SessionCutoffs = {
  idleBefore: number;
  maxBefore: number;
  lastingIdleBefore: number;
  lastingMaxBefore: number;
};
