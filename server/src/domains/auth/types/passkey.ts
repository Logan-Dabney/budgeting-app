// The shapes PasskeyService takes and returns (../interfaces/passkey-service.ts).

/** What sessions and Face ID need from the settings. */
export type PasskeyConfig = { encryptionKey: Buffer; appPasscode: string; appOrigin?: string | null };

/** A new session token, and how long it lasts without use. */
export type NewSession = { token: string; expiresInSeconds: number };
