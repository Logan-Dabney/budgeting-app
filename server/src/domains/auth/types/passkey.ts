// The shapes PasskeyService takes and returns (../interfaces/passkey-service.ts).

import type { PersonRow } from '../../../db/types/person.ts';

/** What sessions and Face ID need from the settings. */
export type PasskeyConfig = { encryptionKey: Buffer; appPasscode: string; appOrigin?: string | null };

/** Whose session a request came with. */
export type SignedInPerson = Pick<PersonRow, 'id' | 'name' | 'role'>;

/** A new session token, and how long it lasts without use. */
export type NewSession = { token: string; expiresInSeconds: number };
