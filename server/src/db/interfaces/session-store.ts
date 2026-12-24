// The sessions table: sign-in sessions (domains/auth/passkey-service.ts). Session
// tokens never reach the store: callers pass the token's hash. The rules for
// when a session ends (idle and age limits, a changed passcode) stay in
// domains/auth/passkey-service.ts, which works out the cut-off times and passes them in.
import type { SessionRow, NewSession, SessionCutoffs } from '../types/session.ts';

export interface IReadonlySessionStore {
  getSessionByHash(tokenHash: string): SessionRow | undefined;
}

export interface ISessionStore extends IReadonlySessionStore {
  insertSession(session: NewSession): void;
  /** Keeps a session alive. */
  setSessionLastUsedAt(tokenHash: string, lastUsedAt: number): void;
  deleteSession(tokenHash: string): void;
  /** Ends sessions past their limits (see SessionCutoffs). */
  deleteExpiredSessions(cutoffs: SessionCutoffs): void;
  /** Ends a person's passcode sessions signed in with any other passcode than `mark`. Face ID sessions stay. */
  deletePasscodeSessionsExcept(personId: number, mark: string): void;
  /** Ends all of a person's sessions but this one, however they signed in. */
  deleteSessionsExcept(personId: number, tokenHash: string): void;
  /** Ends all of a person's sessions, however they signed in. */
  deleteSessionsOf(personId: number): void;
  /** After their passcode changed, for the session that stays. A Face ID session has no mark, and gets none. */
  setSessionPasscodeMark(tokenHash: string, mark: string): void;
}
