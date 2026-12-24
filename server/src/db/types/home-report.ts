// What the home report returns (db/reports/home-report.ts).
import type { HomeValueRow } from './home-value.ts';

/** A home (a property account) with its home_values details, null when it has none. */
export type HomeSummaryRow = {
  account_id: string;
  name: string;
  balance_current: number | null;
  updated_at: string;
} & { [K in Exclude<keyof HomeValueRow, 'account_id' | 'last_attempt_at'>]: HomeValueRow[K] | null };

/** A home due a refresh, with its account's name (account_labels). The query keeps only homes with an address. */
export type HomeToRefresh = Omit<HomeValueRow, 'address'> & { address: string; name: string; is_private: 0 | 1 };
