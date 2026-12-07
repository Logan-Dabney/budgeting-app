// The home summary (domains/home/homevalue.ts homeSummary): each home with its value
// details, and the homes due a RentCast refresh. Read-only. The mortgages that
// count against a home come from the account store.
import type { DatabaseSync } from 'node:sqlite';
import type { HomeValueRow } from '../../types/home-value.ts';
import { rows } from '../../rows.ts';

const isProperty = "a.type = 'other' AND a.subtype = 'property'";

/** A home (a property account) with its home_values details, null when it has none. */
export type HomeSummaryRow = {
  account_id: string;
  name: string;
  balance_current: number | null;
  updated_at: string;
} & { [K in Exclude<keyof HomeValueRow, 'account_id' | 'last_attempt_at'>]: HomeValueRow[K] | null };

export interface HomeReads {
  /** Every home, by name. */
  homes(): HomeSummaryRow[];
  /** Homes with automatic updates on and an address, with the account's name. */
  getHomesToRefresh(): (HomeValueRow & { name: string })[];
}

export function homeReads(db: DatabaseSync) {
  const homes = db.prepare(
    `SELECT a.account_id, a.name, a.balance_current, a.updated_at, h.address, h.property_type,
      h.auto_update, h.mortgage_account_id, h.bedrooms, h.bathrooms, h.square_footage, h.rentcast_facts, h.comparables,
      h.estimate_low, h.estimate_high, h.estimated_at, h.last_error
    FROM accounts a LEFT JOIN home_values h USING (account_id) WHERE ${isProperty} ORDER BY a.name`,
  );
  const toRefresh = db.prepare(
    `SELECT h.*, a.name FROM home_values h JOIN accounts a USING (account_id)
    WHERE h.auto_update = 1 AND h.address IS NOT NULL AND h.address != ''`,
  );

  return {
    homes: () => rows<HomeSummaryRow>(homes.all()),
    getHomesToRefresh: () => rows<HomeValueRow & { name: string }>(toRefresh.all()),
  } satisfies HomeReads;
}
