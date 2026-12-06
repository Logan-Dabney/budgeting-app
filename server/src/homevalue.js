// Your home's estimated value, kept current for you.
//
// A home is a manual account of kind 'property'. Give it an address and turn
// on "update automatically", and once a month the server asks RentCast's
// value estimate (AVM) for a fresh number. RentCast's free plan allows 50
// requests a month; one home checked monthly uses 1. Without an API key, or
// with automatic updates off, the value you type in stays put.
//
// Zillow's Zestimate API and Redfin have no public API any more, and
// scraping them breaks their terms, so RentCast is the source here.
import { addDays } from './dates.js';

export const RENTCAST_VALUE_URL = 'https://api.rentcast.io/v1/avm/value';
export const REFRESH_DAYS = 30;
// A hard cap on RentCast requests per calendar month, counting every try
// (good or failed), kept in the database so a restart doesn't reset it.
// RENTCAST_MONTHLY_LIMIT can lower or raise it, never past the free plan's 50.
export const DEFAULT_MONTHLY_LIMIT = 2;
export const MAX_MONTHLY_LIMIT = 50;

export function monthlyLimit(value) {
  const n = Math.floor(Number(value));
  if (value === undefined || value === null || value === '' || !Number.isFinite(n)) return DEFAULT_MONTHLY_LIMIT;
  return Math.min(Math.max(n, 0), MAX_MONTHLY_LIMIT);
}

export function rentcastUsage(db, today, limit = DEFAULT_MONTHLY_LIMIT) {
  const month = today.slice(0, 7);
  const used = db.prepare('SELECT requests FROM rentcast_usage WHERE month = ?').get(month)?.requests ?? 0;
  return { month, used, limit: monthlyLimit(limit), left: Math.max(0, monthlyLimit(limit) - used) };
}

// Takes one request from this month's allowance, or returns false when none
// are left. Runs before the request is sent, so nothing can slip past it.
function takeRequest(db, today, limit) {
  const usage = rentcastUsage(db, today, limit);
  if (usage.left <= 0) return false;
  db.prepare(
    `INSERT INTO rentcast_usage (month, requests) VALUES (?, 1)
    ON CONFLICT(month) DO UPDATE SET requests = requests + 1`,
  ).run(usage.month);
  return true;
}

// RentCast's property types. 'Single Family' is the default when you don't pick one.
export const PROPERTY_TYPES = ['Single Family', 'Condo', 'Townhouse', 'Manufactured', 'Multi-Family'];

const round0 = (n) => Math.round(n);
const isProperty = "a.type = 'other' AND a.subtype = 'property'";

export class HomeValueError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// One value estimate from RentCast. Returns { value, low, high }.
// Beds, baths and square footage are optional. When given, RentCast uses
// them instead of its own public records, which can be out of date (an
// addition or finished basement it doesn't know about).
export async function fetchRentcastValue({
  apiKey,
  address,
  propertyType,
  bedrooms,
  bathrooms,
  squareFootage,
  fetchImpl = fetch,
}) {
  const params = new URLSearchParams({ address });
  if (propertyType) params.set('propertyType', propertyType);
  if (bedrooms != null) params.set('bedrooms', String(bedrooms));
  if (bathrooms != null) params.set('bathrooms', String(bathrooms));
  if (squareFootage != null) params.set('squareFootage', String(squareFootage));
  let res;
  try {
    res = await fetchImpl(`${RENTCAST_VALUE_URL}?${params}`, {
      headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new HomeValueError(`Couldn't reach RentCast: ${err.message}`, 502);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const why = {
      400: "RentCast couldn't find that address. Check the street, city, state and ZIP.",
      401: 'RentCast rejected the API key. Check RENTCAST_API_KEY in the server .env.',
      403: 'RentCast says the API key has no active plan. Pick the free Developer plan in your RentCast dashboard.',
      404: 'RentCast has no estimate for that address (not enough nearby sales).',
      429: 'RentCast is rate limiting. It will try again tomorrow.',
    }[res.status];
    throw new HomeValueError(why || body.message || `RentCast error ${res.status}`, res.status);
  }
  if (!Number.isFinite(body.price) || body.price <= 0)
    throw new HomeValueError('RentCast returned no value for that address', 404);
  return {
    value: round0(body.price),
    low: Number.isFinite(body.priceRangeLow) ? round0(body.priceRangeLow) : null,
    high: Number.isFinite(body.priceRangeHigh) ? round0(body.priceRangeHigh) : null,
    // What RentCast used for the home, to spot records that are off.
    facts: subjectFacts(body.subjectProperty),
    comparables: Array.isArray(body.comparables) ? body.comparables.length : null,
  };
}

function subjectFacts(p) {
  if (!p || typeof p !== 'object') return null;
  const pick = (v) => (Number.isFinite(v) ? v : null);
  const facts = {
    bedrooms: pick(p.bedrooms),
    bathrooms: pick(p.bathrooms),
    square_footage: pick(p.squareFootage),
    lot_size: pick(p.lotSize),
    year_built: pick(p.yearBuilt),
    property_type: typeof p.propertyType === 'string' ? p.propertyType : null,
    last_sale_price: pick(p.lastSalePrice),
    last_sale_date: typeof p.lastSaleDate === 'string' ? p.lastSaleDate.slice(0, 10) : null,
  };
  return Object.values(facts).some((v) => v != null) ? facts : null;
}

export function getHomeDetails(db, accountId) {
  return db.prepare('SELECT * FROM home_values WHERE account_id = ?').get(accountId) ?? null;
}

// Save the address and options for a home. A new or changed address clears
// the last estimate so the next refresh happens right away.
const DETAIL_KEYS = ['bedrooms', 'bathrooms', 'square_footage'];

export function saveHomeDetails(db, accountId, { address, propertyType, autoUpdate, mortgageAccountId, details = {} }) {
  const existing = getHomeDetails(db, accountId);
  const next = {
    ...Object.fromEntries(DETAIL_KEYS.map((k) => [k, details[k] !== undefined ? details[k] : (existing?.[k] ?? null)])),
    address: address !== undefined ? address : (existing?.address ?? null),
    property_type: propertyType !== undefined ? propertyType : (existing?.property_type ?? null),
    auto_update: autoUpdate !== undefined ? (autoUpdate ? 1 : 0) : (existing?.auto_update ?? 0),
    mortgage_account_id: mortgageAccountId !== undefined ? mortgageAccountId : (existing?.mortgage_account_id ?? null),
  };
  // New details mean a new estimate is due (it still counts toward the monthly cap).
  const moved =
    !existing ||
    existing.address !== next.address ||
    existing.property_type !== next.property_type ||
    DETAIL_KEYS.some((k) => existing[k] !== next[k]);
  db.prepare(
    `INSERT INTO home_values (account_id, address, property_type, auto_update, mortgage_account_id,
      bedrooms, bathrooms, square_footage)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id) DO UPDATE SET address = excluded.address, property_type = excluded.property_type,
      auto_update = excluded.auto_update, mortgage_account_id = excluded.mortgage_account_id,
      bedrooms = excluded.bedrooms, bathrooms = excluded.bathrooms, square_footage = excluded.square_footage`,
  ).run(
    accountId,
    next.address,
    next.property_type,
    next.auto_update,
    next.mortgage_account_id,
    next.bedrooms,
    next.bathrooms,
    next.square_footage,
  );
  if (moved) {
    db.prepare(
      `UPDATE home_values SET estimate_low = NULL, estimate_high = NULL, estimated_at = NULL,
      last_attempt_at = NULL, last_error = NULL WHERE account_id = ?`,
    ).run(accountId);
  }
  return getHomeDetails(db, accountId);
}

// Homes due for a new estimate: automatic updates on, an address, no estimate
// in the last 30 days, and not already tried today (so a bad address or an
// outage costs one try a day, and failed requests aren't billed anyway).
function dueHomes(db, today, { accountId, force }) {
  const rows = db
    .prepare(
      `SELECT h.*, a.name FROM home_values h JOIN accounts a USING (account_id)
    WHERE h.auto_update = 1 AND h.address IS NOT NULL AND h.address != ''`,
    )
    .all();
  return rows.filter((h) => {
    if (accountId) return h.account_id === accountId;
    if (force) return true;
    if (h.last_attempt_at === today) return false;
    return !h.estimated_at || h.estimated_at <= addDays(today, -REFRESH_DAYS);
  });
}

// Ask RentCast for every home that's due, within the monthly cap. Returns what happened to each.
export async function refreshHomeValues(db, { apiKey, today, accountId, force = false, fetchImpl, limit } = {}) {
  if (!apiKey) return [];
  const results = [];
  for (const home of dueHomes(db, today, { accountId, force })) {
    if (!takeRequest(db, today, limit)) {
      const { limit: max } = rentcastUsage(db, today, limit);
      results.push({
        account_id: home.account_id,
        name: home.name,
        limited: true,
        status: 429,
        error: `This month's ${max} home value lookup${max === 1 ? ' is' : 's are'} used up. The next one can happen on the 1st.`,
      });
      continue;
    }
    try {
      const est = await fetchRentcastValue({
        apiKey,
        address: home.address,
        propertyType: home.property_type,
        fetchImpl,
        bedrooms: home.bedrooms,
        bathrooms: home.bathrooms,
        squareFootage: home.square_footage,
      });
      db.prepare(`UPDATE accounts SET balance_current = ?, updated_at = datetime('now') WHERE account_id = ?`).run(
        est.value,
        home.account_id,
      );
      db.prepare(
        `UPDATE home_values SET estimate_low = ?, estimate_high = ?, estimated_at = ?, last_attempt_at = ?,
        last_error = NULL, rentcast_facts = ?, comparables = ? WHERE account_id = ?`,
      ).run(
        est.low,
        est.high,
        today,
        today,
        est.facts ? JSON.stringify(est.facts) : null,
        est.comparables,
        home.account_id,
      );
      results.push({ account_id: home.account_id, name: home.name, value: est.value, low: est.low, high: est.high });
    } catch (err) {
      db.prepare('UPDATE home_values SET last_attempt_at = ?, last_error = ? WHERE account_id = ?').run(
        today,
        err.message,
        home.account_id,
      );
      results.push({ account_id: home.account_id, name: home.name, error: err.message, status: err.status });
    }
  }
  return results;
}

// Each home's value next to its mortgage: what you'd own outright if you sold.
// A home counts the mortgage you tied to it; with one home and no tie, all of
// your mortgages count against it.
export function homeSummary(db, { autoAvailable = false, today, limit } = {}) {
  const homes = db
    .prepare(
      `SELECT a.account_id, a.name, a.balance_current, a.updated_at, h.address, h.property_type,
      h.auto_update, h.mortgage_account_id, h.bedrooms, h.bathrooms, h.square_footage, h.rentcast_facts, h.comparables,
      h.estimate_low, h.estimate_high, h.estimated_at, h.last_error
    FROM accounts a LEFT JOIN home_values h USING (account_id) WHERE ${isProperty} ORDER BY a.name`,
    )
    .all();
  const mortgages = db
    .prepare(
      `SELECT account_id, name, balance_current FROM accounts
    WHERE type = 'loan' AND subtype = 'mortgage'`,
    )
    .all();
  const out = homes.map((h) => {
    const tied = h.mortgage_account_id ? mortgages.filter((m) => m.account_id === h.mortgage_account_id) : [];
    const loans = tied.length ? tied : homes.length === 1 ? mortgages : [];
    const value = h.balance_current ?? 0;
    const owed = loans.reduce((s, m) => s + (m.balance_current ?? 0), 0);
    const auto = Boolean(h.auto_update) && Boolean(h.address);
    return {
      account_id: h.account_id,
      name: h.name,
      value: round0(value),
      address: h.address ?? null,
      property_type: h.property_type ?? null,
      details: {
        bedrooms: h.bedrooms ?? null,
        bathrooms: h.bathrooms ?? null,
        square_footage: h.square_footage ?? null,
      },
      rentcast_facts: h.rentcast_facts ? JSON.parse(h.rentcast_facts) : null,
      comparables: h.comparables ?? null,
      source: auto && autoAvailable && h.estimated_at ? 'rentcast' : 'manual',
      auto_update: auto,
      range: h.estimate_low != null && h.estimate_high != null ? { low: h.estimate_low, high: h.estimate_high } : null,
      estimated_at: h.estimated_at ?? null,
      next_estimate: auto && autoAvailable && h.estimated_at ? addDays(h.estimated_at, REFRESH_DAYS) : null,
      last_error: auto ? (h.last_error ?? null) : null,
      mortgages: loans.map((m) => ({
        account_id: m.account_id,
        name: m.name,
        balance: round0(m.balance_current ?? 0),
      })),
      owed: round0(owed),
      equity: round0(value - owed),
      equity_percent: value > 0 ? Math.round(((value - owed) / value) * 100) : null,
    };
  });
  return {
    homes: out,
    auto_available: autoAvailable,
    usage: today ? rentcastUsage(db, today, limit) : null,
    total_value: round0(out.reduce((s, h) => s + h.value, 0)),
    total_equity: round0(out.reduce((s, h) => s + h.equity, 0)),
  };
}
