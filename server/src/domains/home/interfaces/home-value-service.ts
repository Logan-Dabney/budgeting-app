// Home values kept current from RentCast, within a monthly cap, and the home equity view.
// HomeValueService (../home-value-service.ts) fills these.
import type { HomeValueRow } from '../../../db/types/home-value.ts';

/** RentCast requests this month against the cap. */
export type RentcastUsage = { month: string; used: number; limit: number; left: number };

/** A home's address and options as the manual account form saves them; undefined leaves one alone. */
export type HomeDetailsInput = {
  address?: string | null;
  propertyType?: string | null;
  autoUpdate?: boolean;
  mortgageAccountId?: string | null;
  details?: Record<string, number | null>;
};

/** What happened to one home's lookup: its new value, an error, or the cap reached. */
export type HomeRefreshResult = {
  account_id: string;
  name: string;
  value?: number;
  low?: number;
  high?: number;
  limited?: boolean;
  status?: number;
  error?: string;
};

/** Each home's value next to its mortgages, and the totals. */
export type HomeSummary = {
  homes: ({ account_id: string; name: string; value: number; owed: number; equity: number } & Record<
    string,
    unknown
  >)[];
  auto_available: boolean;
  usage: RentcastUsage | null;
  total_value: number;
  total_equity: number;
};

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
