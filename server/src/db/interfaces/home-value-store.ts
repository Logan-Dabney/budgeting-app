// The home_values table: a home's address, options and last value estimate
// (domains/home/home-value-service.ts, domains/accounts/manual-account-service.ts). A home's value
// itself is its account's balance, written through the account store.
import type { HomeValueRow, HomeDetailFields, HomeEstimate } from '../types/home-value.ts';

export interface IReadonlyHomeValueStore {
  getHomeValue(accountId: string): HomeValueRow | undefined;
}

export interface IHomeValueStore extends IReadonlyHomeValueStore {
  /** The address and options you save; the last estimate stays. */
  upsertHomeDetails(accountId: string, details: HomeDetailFields): void;
  /** Forgets the last estimate, so the next refresh happens right away. */
  clearHomeEstimate(accountId: string): void;
  /** A good estimate; clears the last error. */
  setHomeEstimate(accountId: string, estimate: HomeEstimate): void;
  /** A failed try, on attemptedAt. The last good estimate stays. */
  setHomeValueError(accountId: string, attemptedAt: string, error: string): void;
  /** No home counts this account as its mortgage any more, nor it any, when it is a home itself. */
  clearMortgageOfHome(accountId: string): void;
  deleteHomeValue(accountId: string): void;
}
