// Face ID keys (passkeys) and sign-in sessions. Each kind of caller gets its
// own part: the passkey routes, and the sessions they and the passcode sign-in
// hand out. Session tokens never reach this file: callers pass the token's
// hash. The rules for when a session ends (idle and age limits, a changed
// passcode) stay in domains/auth/passkeys.ts, which works out the cut-off times and passes
// them in. Statements run inside whatever transaction() the caller has open,
// as before.
import type { DatabaseSync } from 'node:sqlite';
import { row, rows } from '../rows.ts';

/** A passkeys row: a WebAuthn credential that can unlock the app. */
export interface PasskeyRow {
  /** Credential ID, base64url. */
  id: string;
  /** COSE public key, base64url. */
  public_key: string;
  counter: number;
  /** JSON array, or null. */
  transports: string | null;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

/** A sessions row. Times are milliseconds since 1970. */
export interface SessionRow {
  /** sha256 of the token, hex. The token itself is never stored. */
  token_hash: string;
  /** The Face ID key it was opened with; null for a passcode sign-in. */
  passkey_id: string | null;
  created_at: number;
  last_used_at: number;
  /** 1: a passcode sign-in the device keeps (longer limits). */
  lasting: number;
  /** Passcode sessions: which passcode signed in (an HMAC, see domains/auth/passkeys.ts). */
  passcode_mark: string | null;
}

/** Face ID keys (domains/auth/passkeys.ts). */
export interface PasskeysStore {
  /** Oldest first. */
  all(): PasskeyRow[];
  count(): number;
  byId(id: string): PasskeyRow | undefined;
  /** After a good signature: the authenticator's new counter, and now as last used. */
  markUsed(counter: number, id: string): void;
  /** A key registered twice keeps the first. */
  insert(id: string, publicKey: string, counter: number, transports: string | null, name: string): void;
  /** For Settings, oldest first. */
  list(): Pick<PasskeyRow, 'id' | 'name' | 'created_at' | 'last_used_at'>[];
  /** Its sessions go with it (foreign key). Returns how many rows went (0 or 1). */
  remove(id: string): number;
}

/** Sign-in sessions (domains/auth/passkeys.ts). */
export interface SessionsStore {
  insert(
    tokenHash: string,
    passkeyId: string | null,
    createdAt: number,
    lastUsedAt: number,
    lasting: 0 | 1,
    passcodeMark: string | null,
  ): void;
  byHash(tokenHash: string): SessionRow | undefined;
  /** Keeps a session alive. */
  touch(lastUsedAt: number, tokenHash: string): void;
  remove(tokenHash: string): void;
  /**
   * Ends sessions past their limits. Ordinary sessions go when last used
   * before idleBefore or made before maxBefore; every session goes when last
   * used before lastingIdleBefore or made before lastingMaxBefore.
   */
  removeExpired(idleBefore: number, maxBefore: number, lastingIdleBefore: number, lastingMaxBefore: number): void;
  /** Ends passcode sessions signed in with any other passcode than `mark`. */
  removeOtherPasscodes(mark: string): void;
}

export function sessionsData(db: DatabaseSync) {
  const all = db.prepare('SELECT * FROM passkeys ORDER BY created_at');
  const count = db.prepare('SELECT COUNT(*) AS n FROM passkeys');
  const byId = db.prepare('SELECT * FROM passkeys WHERE id = ?');
  const markUsed = db.prepare("UPDATE passkeys SET counter = ?, last_used_at = datetime('now') WHERE id = ?");
  const insert = db.prepare(
    `INSERT INTO passkeys (id, public_key, counter, transports, name) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`,
  );
  const list = db.prepare('SELECT id, name, created_at, last_used_at FROM passkeys ORDER BY created_at');
  const remove = db.prepare('DELETE FROM passkeys WHERE id = ?');

  const sessionInsert = db.prepare(
    `INSERT INTO sessions (token_hash, passkey_id, created_at, last_used_at, lasting, passcode_mark)
      VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const sessionByHash = db.prepare('SELECT * FROM sessions WHERE token_hash = ?');
  const sessionTouch = db.prepare('UPDATE sessions SET last_used_at = ? WHERE token_hash = ?');
  const sessionRemove = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const sessionsExpired = db.prepare(
    `DELETE FROM sessions WHERE (lasting = 0 AND (last_used_at < ? OR created_at < ?))
      OR last_used_at < ? OR created_at < ?`,
  );
  const otherPasscodes = db.prepare('DELETE FROM sessions WHERE passcode_mark IS NOT NULL AND passcode_mark <> ?');

  return {
    passkeys: {
      all: () => rows<PasskeyRow>(all.all()),
      count: () => count.get().n as number,
      byId: (id) => row<PasskeyRow>(byId.get(id)),
      markUsed: (counter, id) => void markUsed.run(counter, id),
      insert(id, publicKey, counter, transports, name) {
        insert.run(id, publicKey, counter, transports, name);
      },
      list: () => rows<Pick<PasskeyRow, 'id' | 'name' | 'created_at' | 'last_used_at'>>(list.all()),
      remove: (id) => Number(remove.run(id).changes),
    },
    sessions: {
      insert(tokenHash, passkeyId, createdAt, lastUsedAt, lasting, passcodeMark) {
        sessionInsert.run(tokenHash, passkeyId, createdAt, lastUsedAt, lasting, passcodeMark);
      },
      byHash: (tokenHash) => row<SessionRow>(sessionByHash.get(tokenHash)),
      touch: (lastUsedAt, tokenHash) => void sessionTouch.run(lastUsedAt, tokenHash),
      remove: (tokenHash) => void sessionRemove.run(tokenHash),
      removeExpired(idleBefore, maxBefore, lastingIdleBefore, lastingMaxBefore) {
        sessionsExpired.run(idleBefore, maxBefore, lastingIdleBefore, lastingMaxBefore);
      },
      removeOtherPasscodes: (mark) => void otherPasscodes.run(mark),
    },
  } satisfies {
    passkeys: PasskeysStore;
    sessions: SessionsStore;
  };
}
