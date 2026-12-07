// Home values kept current from RentCast, within a monthly cap, and the home equity view.
// HomeValueService (../home-value-service.ts) fills these.
import type { HomeValueRow } from '../../../db/types/home-value.ts';
import type { RentcastUsage, HomeDetailsInput, HomeRefreshResult, HomeSummary } from '../types/home-value.ts';

export interface IReadonlyHomeValueService {
  /** True when home values can update themselves (a RentCast API key is set). */
  hasHomeValueLookups(): boolean;
  /** This month's (from `today`) requests against the cap. */
  getRentcastUsage(today: string): RentcastUsage;
  getHomeDetails(accountId: string): HomeValueRow | null;
  /** The usage is left out (null) when `today` isn't given. */
  getHomeSummary(today?: string): HomeSummary;
}

export interface IHomeValueService extends IReadonlyHomeValueService {
  /** A new or changed address or detail clears the last estimate, so the next lookup is due. */
  saveHomeDetails(accountId: string, input: HomeDetailsInput): HomeValueRow | null;
  /** Asks RentCast for every home that's due (or `accountId` only; `force` for every one), within the cap. */
  refreshHomeValues(today: string, options?: { accountId?: string; force?: boolean }): Promise<HomeRefreshResult[]>;
  /** "Update now" for one home; null when it has no address or automatic updates off. */
  refreshHome(accountId: string, today: string): Promise<HomeRefreshResult | null>;
}
