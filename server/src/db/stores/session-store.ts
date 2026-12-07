// The sessions table. Statements run inside whatever transaction the caller has open.
import type { DatabaseSync } from 'node:sqlite';
import type { ISessionStore } from '../interfaces/session-store.ts';
import type { SessionRow, NewSession, SessionCutoffs } from '../types/session.ts';
import { Statement } from '../statement.ts';

export class SessionStore implements ISessionStore {
  #byHash: Statement<[tokenHash: string], SessionRow>;
  #insert: Statement<NewSession>;
  #setLastUsedAt: Statement<{ tokenHash: string; lastUsedAt: number }>;
  #delete: Statement<[tokenHash: string]>;
  #deleteExpired: Statement<SessionCutoffs>;
  #deletePasscodeExcept: Statement<[mark: string]>;

  constructor(db: DatabaseSync) {
    this.#byHash = new Statement(db, 'SELECT * FROM sessions WHERE token_hash = ?');
    this.#insert = new Statement(
      db,
      `INSERT INTO sessions (token_hash, passkey_id, created_at, last_used_at, lasting, passcode_mark)
        VALUES (:token_hash, :passkey_id, :created_at, :last_used_at, :lasting, :passcode_mark)`,
    );
    this.#setLastUsedAt = new Statement(
      db,
      'UPDATE sessions SET last_used_at = :lastUsedAt WHERE token_hash = :tokenHash',
    );
    this.#delete = new Statement(db, 'DELETE FROM sessions WHERE token_hash = ?');
    this.#deleteExpired = new Statement(
      db,
      `DELETE FROM sessions
        WHERE (lasting = 0 AND (last_used_at < :idleBefore OR created_at < :maxBefore))
          OR last_used_at < :lastingIdleBefore OR created_at < :lastingMaxBefore`,
    );
    this.#deletePasscodeExcept = new Statement(
      db,
      'DELETE FROM sessions WHERE passcode_mark IS NOT NULL AND passcode_mark <> ?',
    );
  }

  getSessionByHash(tokenHash: string): SessionRow | undefined {
    return this.#byHash.get(tokenHash);
  }

  insertSession(session: NewSession): void {
    this.#insert.run({
      token_hash: session.token_hash,
      passkey_id: session.passkey_id,
      created_at: session.created_at,
      last_used_at: session.last_used_at,
      lasting: session.lasting,
      passcode_mark: session.passcode_mark,
    });
  }

  setSessionLastUsedAt(tokenHash: string, lastUsedAt: number): void {
    this.#setLastUsedAt.run({ tokenHash, lastUsedAt });
  }

  deleteSession(tokenHash: string): void {
    this.#delete.run(tokenHash);
  }

  deleteExpiredSessions(cutoffs: SessionCutoffs): void {
    this.#deleteExpired.run({
      idleBefore: cutoffs.idleBefore,
      maxBefore: cutoffs.maxBefore,
      lastingIdleBefore: cutoffs.lastingIdleBefore,
      lastingMaxBefore: cutoffs.lastingMaxBefore,
    });
  }

  deletePasscodeSessionsExcept(mark: string): void {
    this.#deletePasscodeExcept.run(mark);
  }
}
