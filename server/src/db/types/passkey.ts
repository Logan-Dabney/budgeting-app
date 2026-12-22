// Rows of the passkeys table: the Face ID keys (WebAuthn credentials) that can unlock the app.

/** A passkeys row. */
export type PasskeyRow = {
  /** Credential ID, base64url. */
  id: string;
  /** Whose key it is. */
  person_id: number;
  /** COSE public key, base64url. */
  public_key: string;
  counter: number;
  /** JSON array, or null. */
  transports: string | null;
  name: string;
  created_at: string;
  last_used_at: string | null;
};

/** What Settings lists for a key: no public key or counter. */
export type PasskeySummary = Pick<PasskeyRow, 'id' | 'name' | 'created_at' | 'last_used_at'>;

/** A new key: the columns the caller fills in (created_at and last_used_at are the table's). */
export type NewPasskey = Pick<PasskeyRow, 'id' | 'person_id' | 'public_key' | 'counter' | 'transports' | 'name'>;
