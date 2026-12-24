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
import { errorMessage, errorStatus } from '../../utils/http-errors.ts';
import { monthlyLimit } from '../../config/limits.ts';
import type { HomeDetailFields, HomeValueRow } from '../../db/types/home-value.ts';
import { RentCastError } from '../../clients/rentcast/rentcast-client.ts';
import type { IRentCastClient } from '../../clients/rentcast/interfaces/rentcast-client.ts';
import type { IHomeValueStore } from '../../db/interfaces/home-value-store.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { IReadonlyHomeReport } from '../../db/interfaces/home-report.ts';
import type { HomeToRefresh } from '../../db/types/home-report.ts';
import type { IRentcastUsageStore } from '../../db/interfaces/rentcast-usage-store.ts';
import type { INetWorthService } from '../insights/interfaces/net-worth-service.ts';
import type { ILogService } from '../logging/interfaces/log-service.ts';
import type { IHomeValueService } from './interfaces/home-value-service.ts';
import type { HomeDetailsInput, HomeRefreshResult, HomeSummary, RentcastUsage } from './types/home-value.ts';

export const REFRESH_DAYS = 30;
// RentCast requests this month against a hard cap that counts every try
// (good or failed), kept in the database so a restart doesn't reset it. The
// cap's limits are in config/constants.ts; monthlyLimit (config/limits.ts) reads the setting.

// RentCast's property types. 'Single Family' is the default when you don't pick one.
export const PROPERTY_TYPES = ['Single Family', 'Condo', 'Townhouse', 'Manufactured', 'Multi-Family'];

const DETAIL_KEYS = ['bedrooms', 'bathrooms', 'square_footage'] as const;

export class HomeValueService implements IHomeValueService {
  #homeValueStore: IHomeValueStore;
  #accountStore: IAccountStore;
  #homeReport: IReadonlyHomeReport;
  #rentcastUsageStore: IRentcastUsageStore;
  #netWorthService: INetWorthService;
  #getRentcastClient: () => IRentCastClient | null;
  #getMonthlyLimit: () => number | undefined;
  #logService: ILogService;

  constructor({
    homeValueStore,
    accountStore,
    homeReport,
    rentcastUsageStore,
    netWorthService,
    getRentcastClient,
    getMonthlyLimit,
    logService,
  }: {
    homeValueStore: IHomeValueStore;
    accountStore: IAccountStore;
    homeReport: IReadonlyHomeReport;
    rentcastUsageStore: IRentcastUsageStore;
    netWorthService: INetWorthService;
    /** Null without RENTCAST_API_KEY: then nothing is ever asked. The key can change while the server runs. */
    getRentcastClient: () => IRentCastClient | null;
    /** RENTCAST_MONTHLY_LIMIT; the default when not set. */
    getMonthlyLimit: () => number | undefined;
    logService: ILogService;
  }) {
    this.#homeValueStore = homeValueStore;
    this.#accountStore = accountStore;
    this.#homeReport = homeReport;
    this.#rentcastUsageStore = rentcastUsageStore;
    this.#netWorthService = netWorthService;
    this.#getRentcastClient = getRentcastClient;
    this.#getMonthlyLimit = getMonthlyLimit;
    this.#logService = logService;
  }

  /** True when home values can update themselves (a RentCast API key is set). */
  hasHomeValueLookups(): boolean {
    return Boolean(this.#getRentcastClient());
  }

  getRentcastUsage(today: string): RentcastUsage {
    const limit = this.#getMonthlyLimit();
    const month = today.slice(0, 7);
    const used = this.#rentcastUsageStore.getRentcastRequestsUsed(month);
    return { month, used, limit: monthlyLimit(limit), left: Math.max(0, monthlyLimit(limit) - used) };
  }

  // Takes one request from this month's allowance, or returns false when none
  // are left. Runs before the request is sent, so nothing can slip past it.
  #takeRequest(today: string): boolean {
    return this.#rentcastUsageStore.takeRentcastRequest(today.slice(0, 7), monthlyLimit(this.#getMonthlyLimit()));
  }

  getHomeDetails(accountId: string): HomeValueRow | null {
    return this.#homeValueStore.getHomeValue(accountId) ?? null;
  }

  // Save the address and options for a home. A new or changed address clears
  // the last estimate so the next refresh happens right away.
  saveHomeDetails(
    accountId: string,
    { address, propertyType, autoUpdate, mortgageAccountId, details = {} }: HomeDetailsInput,
  ): HomeValueRow | null {
    const existing = this.getHomeDetails(accountId);
    const next = {
      ...(Object.fromEntries(
        DETAIL_KEYS.map((k) => [k, details[k] !== undefined ? details[k] : (existing?.[k] ?? null)]),
      ) as Pick<HomeDetailFields, 'bedrooms' | 'bathrooms' | 'square_footage'>),
      address: address !== undefined ? address : (existing?.address ?? null),
      property_type: propertyType !== undefined ? propertyType : (existing?.property_type ?? null),
      auto_update: autoUpdate !== undefined ? (autoUpdate ? 1 : 0) : (existing?.auto_update ?? 0),
      mortgage_account_id:
        mortgageAccountId !== undefined ? mortgageAccountId : (existing?.mortgage_account_id ?? null),
    };
    // New details mean a new estimate is due (it still counts toward the monthly cap).
    const moved =
      !existing ||
      existing.address !== next.address ||
      existing.property_type !== next.property_type ||
      DETAIL_KEYS.some((k) => existing[k] !== next[k]);
    this.#homeValueStore.upsertHomeDetails(accountId, next);
    if (moved) {
      this.#homeValueStore.clearHomeEstimate(accountId);
    }
    return this.getHomeDetails(accountId);
  }

  // Homes due for a new estimate: automatic updates on, an address, no estimate
  // in the last 30 days, and not already tried today (so a bad address or an
  // outage costs one try a day, and failed requests aren't billed anyway).
  #getDueHomes(today: string, { accountId, force }: { accountId?: string; force: boolean }): HomeToRefresh[] {
    const rows = this.#homeReport.getHomesToRefresh();
    return rows.filter((h) => {
      if (accountId) return h.account_id === accountId;
      if (force) return true;
      if (h.last_attempt_at === today) return false;
      return !h.estimated_at || h.estimated_at <= addDays(today, -REFRESH_DAYS);
    });
  }

  // Ask RentCast for every home that's due, within the monthly cap. Returns what
  // happened to each. Without a RentCast client (no API key) nothing is asked.
  async refreshHomeValues(
    today: string,
    { accountId, force = false }: { accountId?: string; force?: boolean } = {},
  ): Promise<HomeRefreshResult[]> {
    const rentcast = this.#getRentcastClient();
    if (!rentcast) return [];
    const results: HomeRefreshResult[] = [];
    const homeValues = this.#homeValueStore;
    const accounts = this.#accountStore;
    for (const home of this.#getDueHomes(today, { accountId, force })) {
      if (!this.#takeRequest(today)) {
        const { limit: max } = this.getRentcastUsage(today);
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
        const what = `Updating the value of ${home.name} failed`;
        // The owner reads the log. Who added a private home sees on it what went wrong.
        if (!home.is_private) {
          if (err instanceof RentCastError) this.#logService.logWarning(`${what}: ${err.message}`);
          else this.#logService.logWarning(what, err);
        }
        homeValues.setHomeValueError(home.account_id, today, errorMessage(err));
        results.push({
          account_id: home.account_id,
          name: home.name,
          error: errorMessage(err),
          status: errorStatus(err),
        });
      }
    }
    return results;
  }

  // "Update now" for one home (one request, within the cap). Returns what
  // happened, or null when that home has no address or automatic updates off.
  // A new value is counted in today's net worth.
  async refreshHome(accountId: string, today: string): Promise<HomeRefreshResult | null> {
    const [result] = await this.refreshHomeValues(today, { accountId });
    if (!result) return null;
    if (!result.limited && !result.error) this.#netWorthService.recordNetWorth(today);
    return result;
  }

  // Each home's value next to its mortgage: what you'd own outright if you sold.
  // A home counts the mortgage you tied to it; with one home and no tie, all of
  // your mortgages count against it.
  getHomeSummary(today?: string): HomeSummary {
    const autoAvailable = this.hasHomeValueLookups();
    const reads = this.#homeReport;
    const homes = reads.getHomesByName();
    const mortgages = this.#accountStore.getSharedAccountsOfType('loan', 'mortgage');
    const out = homes.map((h) => {
      const tied = h.mortgage_account_id ? mortgages.filter((m) => m.account_id === h.mortgage_account_id) : [];
      const loans = tied.length ? tied : homes.length === 1 ? mortgages : [];
      const value = h.balance_current ?? 0;
      const owed = loans.reduce((s, m) => s + (m.balance_current ?? 0), 0);
      const auto = Boolean(h.auto_update) && Boolean(h.address);
      return {
        account_id: h.account_id,
        name: h.name,
        value: Math.round(value),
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
        range:
          h.estimate_low != null && h.estimate_high != null ? { low: h.estimate_low, high: h.estimate_high } : null,
        estimated_at: h.estimated_at ?? null,
        next_estimate: auto && autoAvailable && h.estimated_at ? addDays(h.estimated_at, REFRESH_DAYS) : null,
        last_error: auto ? (h.last_error ?? null) : null,
        mortgages: loans.map((m) => ({
          account_id: m.account_id,
          name: m.name,
          balance: Math.round(m.balance_current ?? 0),
        })),
        owed: Math.round(owed),
        equity: Math.round(value - owed),
        equity_percent: value > 0 ? Math.round(((value - owed) / value) * 100) : null,
      };
    });
    return {
      homes: out,
      auto_available: autoAvailable,
      usage: today ? this.getRentcastUsage(today) : null,
      total_value: Math.round(out.reduce((s, h) => s + h.value, 0)),
      total_equity: Math.round(out.reduce((s, h) => s + h.equity, 0)),
    };
  }
}
