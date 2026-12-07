// The home summary (domains/home/home-value-service.ts): each home with its value
// details, and the homes due a RentCast refresh. The mortgages that count
// against a home come from the account store.
import type { HomeSummaryRow, HomeToRefresh } from '../types/home-report.ts';

export interface IReadonlyHomeReport {
  /** Every home, by name. */
  getHomesByName(): HomeSummaryRow[];
  /** Homes with automatic updates on and an address, with the account's name. */
  getHomesToRefresh(): HomeToRefresh[];
}
