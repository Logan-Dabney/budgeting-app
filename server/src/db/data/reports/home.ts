// The home summary (domains/home/homevalue.ts homeSummary): each home with its value
// details, and the mortgages that count against it. Read-only.
import type { DatabaseSync } from 'node:sqlite';
import type { HomeRow } from '../home.ts';
import { rows } from '../../rows.ts';

const isProperty = "a.type = 'other' AND a.subtype = 'property'";

/** A home (a property account) with its home_values details, null when it has none. */
export type HomeSummaryRow = {
  account_id: string;
  name: string;
  balance_current: number | null;
  updated_at: string;
} & { [K in Exclude<keyof HomeRow, 'account_id' | 'last_attempt_at'>]: HomeRow[K] | null };

export interface HomeReads {
  /** Every home, by name. */
  homes(): HomeSummaryRow[];
  mortgages(): { account_id: string; name: string; balance_current: number | null }[];
}

export function homeReads(db: DatabaseSync) {
  const homes = db.prepare(
    `SELECT a.account_id, a.name, a.balance_current, a.updated_at, h.address, h.property_type,
      h.auto_update, h.mortgage_account_id, h.bedrooms, h.bathrooms, h.square_footage, h.rentcast_facts, h.comparables,
      h.estimate_low, h.estimate_high, h.estimated_at, h.last_error
    FROM accounts a LEFT JOIN home_values h USING (account_id) WHERE ${isProperty} ORDER BY a.name`,
  );
  const mortgages = db.prepare(
    `SELECT account_id, name, balance_current FROM accounts
    WHERE type = 'loan' AND subtype = 'mortgage'`,
  );

  return {
    homes: () => rows<HomeSummaryRow>(homes.all()),
    mortgages: () => rows<{ account_id: string; name: string; balance_current: number | null }>(mortgages.all()),
  } satisfies HomeReads;
}
