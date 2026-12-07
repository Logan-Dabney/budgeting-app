// The shapes ManualAccountService takes and returns (../interfaces/manual-account-service.ts).
import type { ManualAccountRow } from '../../../db/types/account-report.ts';

/** An account you entered, with the kind the app shows it as (null when none fits). */
export type ManualAccount = ManualAccountRow & { manual_kind: string | null };

/** The kinds you can add, your accounts, and what a home can be. */
export type ManualAccountsOverview = {
  kinds: { id: string; label: string; debt: boolean }[];
  accounts: ManualAccount[];
  property_types: string[];
  home_value_auto: boolean;
};
