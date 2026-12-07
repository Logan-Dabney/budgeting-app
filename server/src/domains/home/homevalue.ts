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
import { addDays } from '../../utils/dates.ts';
import { DEFAULT_RENTCAST_MONTHLY_LIMIT } from '../../config/constants.ts';
import { monthlyLimit } from '../../config/limits.ts';
import type { HomeDetailFields } from '../../db/types/home-value.ts';
import type { IRentCastClient } from '../../clients/rentcast/interfaces/rentcast-client.ts';
import type { Data } from '../../db/index.ts';
import { recordNetWorth } from '../insights/networth.ts';

export const REFRESH_DAYS = 30;
// RentCast requests this month against a hard cap that counts every try
// (good or failed), kept in the database so a restart doesn't reset it. The
// cap's limits are in config/constants.ts; monthlyLimit (config/limits.ts) reads the setting.

export function rentcastUsage(data: Data, today, limit = DEFAULT_RENTCAST_MONTHLY_LIMIT) {
  const month = today.slice(0, 7);
  const used = data.rentcastUsage.getRentcastRequestsUsed(month);
  return { month, used, limit: monthlyLimit(limit), left: Math.max(0, monthlyLimit(limit) - used) };
}

// Takes one request from this month's allowance, or returns false when none
// are left. Runs before the request is sent, so nothing can slip past it.
function takeRequest(data: Data, today, limit) {
  return data.rentcastUsage.takeRentcastRequest(today.slice(0, 7), monthlyLimit(limit));
}

// RentCast's property types. 'Single Family' is the default when you don't pick one.
export const PROPERTY_TYPES = ['Single Family', 'Condo', 'Townhouse', 'Manufactured', 'Multi-Family'];

const round0 = (n) => Math.round(n);

export function getHomeDetails(data: Data, accountId) {
  return data.homeValues.getHomeValue(accountId) ?? null;
}

// Save the address and options for a home. A new or changed address clears
// the last estimate so the next refresh happens right away.
const DETAIL_KEYS = ['bedrooms', 'bathrooms', 'square_footage'];

export function saveHomeDetails(
  data: Data,
  accountId,
  { address, propertyType, autoUpdate, mortgageAccountId, details = {} },
) {
  const existing = getHomeDetails(data, accountId);
  const next = {
    ...(Object.fromEntries(
      DETAIL_KEYS.map((k) => [k, details[k] !== undefined ? details[k] : (existing?.[k] ?? null)]),
    ) as Pick<HomeDetailFields, 'bedrooms' | 'bathrooms' | 'square_footage'>),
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
  data.homeValues.upsertHomeDetails(accountId, next);
  if (moved) {
    data.homeValues.clearHomeEstimate(accountId);
  }
  return getHomeDetails(data, accountId);
}

// Homes due for a new estimate: automatic updates on, an address, no estimate
// in the last 30 days, and not already tried today (so a bad address or an
// outage costs one try a day, and failed requests aren't billed anyway).
function dueHomes(data: Data, today, { accountId, force }) {
  const rows = data.reports.home.getHomesToRefresh();
  return rows.filter((h) => {
    if (accountId) return h.account_id === accountId;
    if (force) return true;
    if (h.last_attempt_at === today) return false;
    return !h.estimated_at || h.estimated_at <= addDays(today, -REFRESH_DAYS);
  });
}

// Ask RentCast for every home that's due, within the monthly cap. Returns what
// happened to each. Without a RentCast client (no API key) nothing is asked.
export async function refreshHomeValues(
  data: Data,
  {
    rentcast,
    today,
    accountId,
    force = false,
    limit,
  }: {
    rentcast?: IRentCastClient | null;
    today?: string;
    accountId?: string;
    force?: boolean;
    limit?: number;
  } = {},
) {
  if (!rentcast) return [];
  const results = [];
  const { homeValues, accounts } = data;
  for (const home of dueHomes(data, today, { accountId, force })) {
    if (!takeRequest(data, today, limit)) {
      const { limit: max } = rentcastUsage(data, today, limit);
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
      const est = await rentcast.estimateValue(home.address, {
        propertyType: home.property_type,
        bedrooms: home.bedrooms,
        bathrooms: home.bathrooms,
        squareFootage: home.square_footage,
      });
      accounts.setAccountBalance(home.account_id, est.value);
      homeValues.setHomeEstimate(home.account_id, {
        estimate_low: est.low,
        estimate_high: est.high,
        estimated_at: today,
        last_attempt_at: today,
        rentcast_facts: est.facts ? JSON.stringify(est.facts) : null,
        comparables: est.comparables,
      });
      results.push({ account_id: home.account_id, name: home.name, value: est.value, low: est.low, high: est.high });
    } catch (err) {
      homeValues.setHomeValueError(home.account_id, today, err.message);
      results.push({ account_id: home.account_id, name: home.name, error: err.message, status: err.status });
    }
  }
  return results;
}

// "Update now" for one home (one request, within the cap). Returns what
// happened, or null when that home has no address or automatic updates off.
// A new value is counted in today's net worth.
export async function refreshHome(
  data: Data,
  accountId,
  { rentcast, today, limit }: { rentcast: IRentCastClient | null; today: string; limit?: number },
) {
  const [result] = await refreshHomeValues(data, { rentcast, today, limit, accountId });
  if (!result) return null;
  if (!result.limited && !result.error) recordNetWorth(data, today);
  return result;
}

// Each home's value next to its mortgage: what you'd own outright if you sold.
// A home counts the mortgage you tied to it; with one home and no tie, all of
// your mortgages count against it.
export function homeSummary(
  data: Data,
  { autoAvailable = false, today, limit }: { autoAvailable?: boolean; today?: string; limit?: number } = {},
) {
  const reads = data.reports.home;
  const homes = reads.getHomesByName();
  const mortgages = data.accounts.getAccountsOfType('loan', 'mortgage');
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
    usage: today ? rentcastUsage(data, today, limit) : null,
    total_value: round0(out.reduce((s, h) => s + h.value, 0)),
    total_equity: round0(out.reduce((s, h) => s + h.equity, 0)),
  };
}
