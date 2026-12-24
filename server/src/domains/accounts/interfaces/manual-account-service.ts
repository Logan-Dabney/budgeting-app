// Accounts you keep up to date yourself (cash, a car or home, crypto, loans), and the rate and
// minimum payment of any card or loan. ManualAccountService (../manual-account-service.ts)
// fills these.
import type { AccountRow } from '../../../db/types/account.ts';
import type { ManualAccount, ManualAccountsOverview } from '../types/manual-account.ts';

export interface IReadonlyManualAccountService {
  /** The ones this person sees. */
  getManualAccounts(viewerId: number): ManualAccount[];
  getManualAccountsOverview(viewerId: number): ManualAccountsOverview;
}

export interface IManualAccountService extends IReadonlyManualAccountService {
  /** Adds an account from the form's fields (400 for one that doesn't check out). `onlyMe`: only who adds it sees it. */
  createManualAccount(
    body: Record<string, unknown>,
    today: string,
    addedBy: number,
    onlyMe?: boolean,
  ): ManualAccount | null;
  /** Null when there is no such account. */
  updateManualAccount(id: string, body: Record<string, unknown>, today: string): ManualAccount | null;
  /** False when there is no such account (a linked one is never removed here). */
  deleteManualAccount(id: string): boolean;
  /** For any card or loan, linked or yours; null when there is no such account. */
  updateDebtTerms(id: string, body: Record<string, unknown>): AccountRow | null;
  /**
   * What the Accounts screen does: also records today's net worth again, and gets a home's
   * first estimate as soon as it's saved (only when one is due).
   */
  addManualAccount(
    body: Record<string, unknown>,
    today: string,
    addedBy: number,
    onlyMe?: boolean,
  ): Promise<ManualAccount | null>;
  changeManualAccount(id: string, body: Record<string, unknown>, today: string): Promise<ManualAccount | null>;
  removeManualAccount(id: string, today: string): boolean;
}
