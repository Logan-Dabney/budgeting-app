// Accounts you keep up to date yourself (cash, a car or home, crypto, loans), and the rate and
// minimum payment of any card or loan. ManualAccountService (../manual-account-service.ts)
// fills these.
import type { AccountRow } from '../../../db/types/account.ts';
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

export interface IReadonlyManualAccountService {
  getManualAccounts(): ManualAccount[];
  getManualAccountsOverview(): ManualAccountsOverview;
}

export interface IManualAccountService extends IReadonlyManualAccountService {
  /** Adds an account from the form's fields (400 for one that doesn't check out). */
  createManualAccount(body: Record<string, unknown>, today?: string): ManualAccount | null;
  /** Null when there is no such account. */
  updateManualAccount(id: string, body: Record<string, unknown>, today?: string): ManualAccount | null;
  /** False when there is no such account (a linked one is never removed here). */
  deleteManualAccount(id: string): boolean;
  /** For any card or loan, linked or yours; null when there is no such account. */
  updateDebtTerms(id: string, body: Record<string, unknown>): AccountRow | null;
  /**
   * What the Accounts screen does: also records today's net worth again, and gets a home's
   * first estimate as soon as it's saved (only when one is due).
   */
  addManualAccount(body: Record<string, unknown>, today: string): Promise<ManualAccount | null>;
  changeManualAccount(id: string, body: Record<string, unknown>, today: string): Promise<ManualAccount | null>;
  removeManualAccount(id: string, today: string): boolean;
}
