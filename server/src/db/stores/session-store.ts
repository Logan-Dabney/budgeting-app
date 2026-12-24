// The sessions table. Statements run inside whatever transaction the caller has open.
import type { ISessionStore } from '../interfaces/session-store.ts';
import type { SessionRow, NewSession, SessionCutoffs } from '../types/session.ts';
import { BaseStore } from './base-store.ts';

export class SessionStore extends BaseStore implements ISessionStore {
  #byHash = this.db.prepare<[tokenHash: string], SessionRow>('SELECT * FROM sessions WHERE token_hash = ?');
  #insert = this.db
    .prepare<NewSession>(`INSERT INTO sessions (token_hash, person_id, passkey_id, created_at, last_used_at, lasting, passcode_mark)
        VALUES (:token_hash, :person_id, :passkey_id, :created_at, :last_used_at, :lasting, :passcode_mark)`);
  #setLastUsedAt = this.db.prepare<{ tokenHash: string; lastUsedAt: number }>(
    'UPDATE sessions SET last_used_at = :lastUsedAt WHERE token_hash = :tokenHash',
  );
  #delete = this.db.prepare<[tokenHash: string]>('DELETE FROM sessions WHERE token_hash = ?');
  #deleteExpired = this.db.prepare<SessionCutoffs>(`DELETE FROM sessions
        WHERE (lasting = 0 AND (last_used_at < :idleBefore OR created_at < :maxBefore))
          OR last_used_at < :lastingIdleBefore OR created_at < :lastingMaxBefore`);
  #deletePasscodeExcept = this.db.prepare<{ personId: number; mark: string }>(
    'DELETE FROM sessions WHERE person_id = :personId AND passcode_mark IS NOT NULL AND passcode_mark <> :mark',
  );
  #deleteExcept = this.db.prepare<{ personId: number; tokenHash: string }>(
    'DELETE FROM sessions WHERE person_id = :personId AND token_hash <> :tokenHash',
  );
  #deleteOfPerson = this.db.prepare<[personId: number]>('DELETE FROM sessions WHERE person_id = ?');
  #setPasscodeMark = this.db.prepare<{ tokenHash: string; mark: string }>(
    'UPDATE sessions SET passcode_mark = :mark WHERE token_hash = :tokenHash AND passcode_mark IS NOT NULL',
  );

  getSessionByHash(tokenHash: string): SessionRow | undefined {
    return this.#byHash.get(tokenHash);
  }

  insertSession(session: NewSession): void {
    this.#insert.run({
      token_hash: session.token_hash,
      person_id: session.person_id,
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

  deletePasscodeSessionsExcept(personId: number, mark: string): void {
    this.#deletePasscodeExcept.run({ personId, mark });
  }

  deleteSessionsExcept(personId: number, tokenHash: string): void {
    this.#deleteExcept.run({ personId, tokenHash });
  }

  deleteSessionsOf(personId: number): void {
    this.#deleteOfPerson.run(personId);
  }

  setSessionPasscodeMark(tokenHash: string, mark: string): void {
    this.#setPasscodeMark.run({ tokenHash, mark });
  }
}
