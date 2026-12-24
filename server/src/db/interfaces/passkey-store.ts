// The passkeys table: Face ID keys (domains/auth/passkey-service.ts).
import type { PasskeyRow, PasskeySummary, NewPasskey } from '../types/passkey.ts';

export interface IReadonlyPasskeyStore {
  /** Every key, with its public key, oldest first. */
  getPasskeysOldestFirst(): PasskeyRow[];
  /** For Settings: a person's keys, names and dates only, oldest first. */
  getPasskeySummariesOldestFirst(personId: number): PasskeySummary[];
  getPasskeyById(id: string): PasskeyRow | undefined;
  countPasskeys(): number;
}

export interface IPasskeyStore extends IReadonlyPasskeyStore {
  /** A key registered twice keeps the first. */
  insertPasskey(passkey: NewPasskey): void;
  /** After a good signature: the authenticator's new counter, and now as last used. */
  markPasskeyUsed(id: string, counter: number): void;
  /** Only when it is that person's. Its sessions go with it (foreign key). Returns how many rows went (0 or 1). */
  deletePasskey(id: string, personId: number): number;
  /** All of a person's keys, and the sessions opened with them. */
  deletePasskeysOf(personId: number): void;
}
