// Rows of the people table: who may use the app.
import type { PersonRole } from '../../../../shared/types/people.ts';

/** A people row. */
export type PersonRow = {
  id: number;
  name: string;
  role: PersonRole;
  /** A member's passcode, hashed; null for the owner, who signs in with APP_PASSCODE. */
  passcode_hash: string | null;
  /** Their side of the usual split with someone else (SharedCostService): 50 and 50 is half. */
  split_weight: number;
  created_at: string;
};

/** Someone to add: the columns the caller fills in. */
export type NewMemberRow = { name: string; passcode_hash: string };
