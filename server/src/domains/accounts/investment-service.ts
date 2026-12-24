// The investment view: what you hold across brokerages (Robinhood etc.),
// what it cost, how it's split up, and dividends and deposits over time.
import { addDays } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import { percentOf } from '../../utils/numbers.ts';
import type { IReadonlyInvestmentReport } from '../../db/interfaces/investment-report.ts';
import type { HoldingWithAccountName } from '../../db/types/account-report.ts';
import type { IReadonlyInvestmentActivityStore } from '../../db/interfaces/investment-activity-store.ts';
import type { IReadonlyNetWorthService } from '../insights/interfaces/net-worth-service.ts';
import type { IReadonlyInvestmentService } from './interfaces/investment-service.ts';
import type { InvestmentSummary, InvestmentHistory } from './types/investment.ts';

// Plaid security types, in the order they're shown.
export const ASSET_CLASSES: { id: string; label: string; types: string[] }[] = [
  { id: 'stocks', label: 'Stocks', types: ['equity'] },
  { id: 'etfs', label: 'ETFs', types: ['etf'] },
  { id: 'funds', label: 'Funds', types: ['mutual fund'] },
  { id: 'bonds', label: 'Bonds', types: ['fixed income'] },
  { id: 'crypto', label: 'Crypto', types: ['cryptocurrency'] },
  { id: 'options', label: 'Options', types: ['derivative'] },
  { id: 'cash', label: 'Cash', types: ['cash'] },
  { id: 'other', label: 'Other', types: [] },
];
const CLASS_BY_TYPE = new Map<string | null, string>(
  ASSET_CLASSES.flatMap((c) => c.types.map((t): [string, string] => [t, c.id])),
);
const classOf = (securityType: string | null): string => CLASS_BY_TYPE.get(securityType) ?? 'other';

export class InvestmentService implements IReadonlyInvestmentService {
  #investmentReport: IReadonlyInvestmentReport;
  #readonlyInvestmentActivityStore: IReadonlyInvestmentActivityStore;
  #netWorthService: IReadonlyNetWorthService;

  constructor({
    investmentReport,
    readonlyInvestmentActivityStore,
    netWorthService,
  }: {
    investmentReport: IReadonlyInvestmentReport;
    readonlyInvestmentActivityStore: IReadonlyInvestmentActivityStore;
    netWorthService: IReadonlyNetWorthService;
  }) {
    this.#investmentReport = investmentReport;
    this.#readonlyInvestmentActivityStore = readonlyInvestmentActivityStore;
    this.#netWorthService = netWorthService;
  }

  getInvestmentSummary(today: string): InvestmentSummary {
    const reads = this.#investmentReport;
    const accounts = reads.getInvestmentAccountsLargestFirst();
    const holdings = reads.getInvestmentHoldings();

    const byAccount = new Map(accounts.map((a): [string, HoldingWithAccountName[]] => [a.account_id, []]));
    for (const h of holdings) byAccount.get(h.account_id)?.push(h);

    const classTotals = new Map<string, number>();
    const addTo = (cls: string, v: number) => classTotals.set(cls, (classTotals.get(cls) ?? 0) + v);
    let total = 0,
      costBasis = 0,
      gainValue = 0;
    const accountRows: InvestmentSummary['accounts'] = [];

    for (const a of accounts) {
      const hs = byAccount.get(a.account_id) ?? [];
      const held = hs.reduce((s, h) => s + (h.institution_value ?? 0), 0);
      // The account balance is what net worth uses, so it's the total here too.
      // Anything the holdings don't cover is shown as cash.
      const value = a.balance_current ?? held;
      total += value;
      if (hs.length) {
        for (const h of hs) addTo(classOf(h.security_type), h.institution_value ?? 0);
        if (value - held > 0.5) addTo('cash', value - held);
      } else {
        // A manual account or a brokerage with no holdings yet.
        addTo(a.subtype === 'crypto' ? 'crypto' : 'other', value);
      }
      let accountGain: number | null = null;
      for (const h of hs) {
        if (h.cost_basis == null || h.security_type === 'cash') continue;
        costBasis += h.cost_basis;
        gainValue += h.institution_value ?? 0;
        accountGain = (accountGain ?? 0) + (h.institution_value ?? 0) - h.cost_basis;
      }
      accountRows.push({
        account_id: a.account_id,
        name: a.name,
        institution: a.kind === 'manual' ? 'Added by hand' : a.institution_name,
        manual: a.kind === 'manual',
        value: round2(value),
        gain: accountGain == null ? null : round2(accountGain),
        updated_at: a.updated_at,
      });
    }

    const positions = holdings
      .map((h) => {
        const value = h.institution_value ?? 0;
        const gain = h.cost_basis == null || h.security_type === 'cash' ? null : round2(value - h.cost_basis);
        return {
          account_id: h.account_id,
          account_name: h.account_name,
          security_id: h.security_id,
          ticker: h.ticker,
          name: h.name,
          asset_class: classOf(h.security_type),
          security_type: h.security_type,
          quantity: h.quantity,
          price: h.institution_price,
          value: round2(value),
          cost_basis: h.cost_basis,
          avg_cost: h.cost_basis != null && h.quantity ? round2(h.cost_basis / h.quantity) : null,
          gain,
          gain_pct: gain == null || !h.cost_basis ? null : percentOf(gain, h.cost_basis),
          weight_pct: percentOf(value, total),
        };
      })
      .sort((x, y) => y.value - x.value);

    const allocation = ASSET_CLASSES.filter((c) => Math.abs(classTotals.get(c.id) ?? 0) >= 0.005)
      .map((c) => ({
        id: c.id,
        label: c.label,
        value: round2(classTotals.get(c.id) ?? 0),
        pct: percentOf(classTotals.get(c.id) ?? 0, total),
      }))
      .sort((x, y) => y.value - x.value);

    const gain = round2(gainValue - costBasis);
    const yearStart = `${today.slice(0, 4)}-01-01`;
    const yearAgo = addDays(today, -365);
    const income = {
      dividends_ytd: round2(
        this.#readonlyInvestmentActivityStore.getSharedInvestmentCashTotal('dividends', yearStart) ?? 0,
      ),
      dividends_12m: round2(
        this.#readonlyInvestmentActivityStore.getSharedInvestmentCashTotal('dividends', yearAgo) ?? 0,
      ),
      deposits_12m: round2(
        this.#readonlyInvestmentActivityStore.getSharedInvestmentCashTotal('deposits', yearAgo) ?? 0,
      ),
      withdrawals_12m: round2(
        this.#readonlyInvestmentActivityStore.getSharedInvestmentCashTotal('withdrawals', yearAgo) ?? 0,
      ),
    };

    const activity = reads.getRecentInvestmentActivity();

    return {
      total: round2(total),
      cost_basis: round2(costBasis),
      gain,
      gain_pct: costBasis ? percentOf(gain, costBasis) : null,
      has_cost_basis: costBasis > 0,
      allocation,
      accounts: accountRows,
      holdings: positions,
      income,
      activity,
    };
  }

  // The investments line from the daily net worth snapshots.
  getInvestmentHistory(fromDate: string): InvestmentHistory {
    const { points, current, went_private } = this.#netWorthService.getNetWorthHistory(fromDate);
    const series = points.map((p) => ({ date: p.date, value: p.investments }));
    const first = series[0];
    return {
      points: series,
      change: first ? round2(current.investments - first.value) : 0,
      since: first?.date ?? null,
      went_private,
    };
  }
}
