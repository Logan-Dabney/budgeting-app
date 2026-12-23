// GET /api/passkeys: a device that can unlock the app as you with Face ID.
export type PasskeyRow = {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
};
