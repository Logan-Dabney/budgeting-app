// Your home's details and value estimates (home_values), and the count of
// RentCast requests made each month (rentcast_usage). Each kind of caller gets
// its own part: the details you save for a home, the RentCast monthly cap, the
// monthly refresh, and demo data. A home's value itself is its account's
// balance, written through accounts.estimates. Statements run inside whatever
// transaction() the caller has open, as before.
import type { DatabaseSync } from 'node:sqlite';
import { row, rows } from '../rows.ts';

/** A home_values row: a manual 'property' account's address and last estimate. */
export interface HomeRow {
  account_id: string;
  address: string | null;
  property_type: string | null;
  auto_update: number;
  /** The mortgage on this home, for equity. */
  mortgage_account_id: string | null;
  estimate_low: number | null;
  estimate_high: number | null;
  /** Day of the last good estimate. */
  estimated_at: string | null;
  /** Day of the last try, good or not. */
  last_attempt_at: string | null;
  last_error: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  square_footage: number | null;
  /** JSON: what RentCast used for the home last time. */
  rentcast_facts: string | null;
  comparables: number | null;
}

/** What saving a home's details writes. */
export interface HomeDetailFields {
  address: string | null;
  property_type: string | null;
  auto_update: number;
  mortgage_account_id: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  square_footage: number | null;
}

/** The address and options you save for a home (domains/home/homevalue.ts saveHomeDetails, domains/accounts/manual.ts). */
export interface HomeDetailsStore {
  get(accountId: string): HomeRow | undefined;
  save(accountId: string, d: HomeDetailFields): void;
  /** Forgets the last estimate, so the next refresh happens right away. */
  clearEstimate(accountId: string): void;
  remove(accountId: string): void;
}

/** The monthly cap on paid RentCast requests (domains/home/homevalue.ts). */
export interface RentcastUsageStore {
  /** Requests made in this month ('YYYY-MM'), 0 if none. */
  used(month: string): number;
  /**
   * Takes one request from the month's allowance and returns true, or returns
   * false when `limit` are used already. Checks and counts in one call, before
   * the request is sent, so nothing can slip past the cap.
   */
  take(month: string, limit: number): boolean;
}

/** Asking RentCast for fresh estimates (domains/home/homevalue.ts refreshHomeValues). */
export interface HomeRefreshStore {
  /** Homes with automatic updates on and an address, with the account's name. */
  candidates(): (HomeRow & { name: string })[];
  saveEstimate(
    low: number | null,
    high: number | null,
    estimatedAt: string,
    attemptedAt: string,
    facts: string | null,
    comparables: number | null,
    accountId: string,
  ): void;
  saveError(attemptedAt: string, error: string, accountId: string): void;
}

/** Demo mode (domains/demo/demo.ts). */
export interface DemoHomeStore {
  insertHome(estimatedAt: string, lastAttemptAt: string): void;
  /** Beds, baths and size for the demo home, and what RentCast used (JSON). */
  fillDetails(facts: string): void;
}

export function homeData(db: DatabaseSync) {
  const get = db.prepare('SELECT * FROM home_values WHERE account_id = ?');
  const save = db.prepare(
    `INSERT INTO home_values (account_id, address, property_type, auto_update, mortgage_account_id,
      bedrooms, bathrooms, square_footage)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id) DO UPDATE SET address = excluded.address, property_type = excluded.property_type,
      auto_update = excluded.auto_update, mortgage_account_id = excluded.mortgage_account_id,
      bedrooms = excluded.bedrooms, bathrooms = excluded.bathrooms, square_footage = excluded.square_footage`,
  );
  const clearEstimate = db.prepare(
    `UPDATE home_values SET estimate_low = NULL, estimate_high = NULL, estimated_at = NULL,
      last_attempt_at = NULL, last_error = NULL WHERE account_id = ?`,
  );
  const remove = db.prepare('DELETE FROM home_values WHERE account_id = ?');

  const used = db.prepare('SELECT requests FROM rentcast_usage WHERE month = ?');
  const count = db.prepare(
    `INSERT INTO rentcast_usage (month, requests) VALUES (?, 1)
    ON CONFLICT(month) DO UPDATE SET requests = requests + 1`,
  );
  const usedIn = (month: string) => row<{ requests: number }>(used.get(month))?.requests ?? 0;

  const candidates = db.prepare(
    `SELECT h.*, a.name FROM home_values h JOIN accounts a USING (account_id)
    WHERE h.auto_update = 1 AND h.address IS NOT NULL AND h.address != ''`,
  );
  const saveEstimate = db.prepare(
    `UPDATE home_values SET estimate_low = ?, estimate_high = ?, estimated_at = ?, last_attempt_at = ?,
        last_error = NULL, rentcast_facts = ?, comparables = ? WHERE account_id = ?`,
  );
  const saveError = db.prepare('UPDATE home_values SET last_attempt_at = ?, last_error = ? WHERE account_id = ?');

  const demoHome = db.prepare(
    `INSERT INTO home_values (account_id, address, property_type, auto_update, estimate_low, estimate_high,
        estimated_at, last_attempt_at) VALUES ('demo-home', '123 Main St, Denver, CO 80202', 'Single Family', 1, 389000, 447000, ?, ?)`,
  );
  const demoDetails = db.prepare(
    `UPDATE home_values SET bedrooms = 4, bathrooms = 2.5, square_footage = 2400, comparables = 15,
      rentcast_facts = ? WHERE account_id = 'demo-home'`,
  );

  return {
    details: {
      get: (accountId) => row<HomeRow>(get.get(accountId)),
      save(accountId, d) {
        save.run(
          accountId,
          d.address,
          d.property_type,
          d.auto_update,
          d.mortgage_account_id,
          d.bedrooms,
          d.bathrooms,
          d.square_footage,
        );
      },
      clearEstimate: (accountId) => void clearEstimate.run(accountId),
      remove: (accountId) => void remove.run(accountId),
    },
    rentcast: {
      used: usedIn,
      take(month, limit) {
        // Written so a limit that isn't a number refuses instead of allowing every request.
        if (!(usedIn(month) < limit)) return false;
        count.run(month);
        return true;
      },
    },
    refresh: {
      candidates: () => rows<HomeRow & { name: string }>(candidates.all()),
      saveEstimate(low, high, estimatedAt, attemptedAt, facts, comparables, accountId) {
        saveEstimate.run(low, high, estimatedAt, attemptedAt, facts, comparables, accountId);
      },
      saveError: (attemptedAt, error, accountId) => void saveError.run(attemptedAt, error, accountId),
    },
    demo: {
      insertHome: (estimatedAt, lastAttemptAt) => void demoHome.run(estimatedAt, lastAttemptAt),
      fillDetails: (facts) => void demoDetails.run(facts),
    },
  } satisfies {
    details: HomeDetailsStore;
    rentcast: RentcastUsageStore;
    refresh: HomeRefreshStore;
    demo: DemoHomeStore;
  };
}
