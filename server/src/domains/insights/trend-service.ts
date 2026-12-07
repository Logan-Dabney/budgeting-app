// Spending trends: month-over-month by category, with plain-language callouts
// like "30% more on Dining Out than in October".
import { monthBounds, shiftMonth } from '../../utils/dates.ts';
import { round2 } from '../../utils/money.ts';
import type { IReadonlyCategoryStore } from '../../db/interfaces/category-store.ts';
import type { IReadonlyTrendReport } from '../../db/interfaces/trend-report.ts';
import type { IReadonlyTrendService } from './interfaces/trend-service.ts';
import type { SpendingTrends, TrendCallout } from './types/trend.ts';

const money0 = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
const monthName = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
};

// Which changes are worth pointing out: big in percent and in dollars.
function compare(
  name: string,
  now: number,
  before: number,
  { minPct = 20, minDollars = 25 }: { minPct?: number; minDollars?: number } = {},
): { direction: 'up' | 'down'; pct: number | null; diff: number } | null {
  const diff = now - before;
  if (Math.abs(diff) < minDollars) return null;
  if (before <= 0) return now >= 50 ? { direction: 'up', pct: null, diff } : null;
  const pct = Math.round((diff / before) * 100);
  if (Math.abs(pct) < minPct) return null;
  return { direction: diff > 0 ? 'up' : 'down', pct, diff };
}

function phrase(c: { name: string; now: number; before: number; direction: string; pct: number | null }): string {
  if (c.pct === null) return `${money0(c.now)} on ${c.name}, up from nothing`;
  const word = c.direction === 'up' ? 'more' : 'less';
  return `${Math.abs(c.pct)}% ${word} on ${c.name} (${money0(c.now)} vs ${money0(c.before)})`;
}

export class TrendService implements IReadonlyTrendService {
  #trendReport: IReadonlyTrendReport;
  #readonlyCategoryStore: IReadonlyCategoryStore;

  constructor({
    trendReport,
    readonlyCategoryStore,
  }: {
    trendReport: IReadonlyTrendReport;
    readonlyCategoryStore: IReadonlyCategoryStore;
  }) {
    this.#trendReport = trendReport;
    this.#readonlyCategoryStore = readonlyCategoryStore;
  }

  // Spending per expense category between two dates (inclusive).
  #getSpendingByCategory(from: string, to: string): Map<number, number> {
    const rows = this.#trendReport.getSpendingByCategory(from, to);
    return new Map(rows.map((r) => [r.id, round2(r.amount)]));
  }

  getSpendingTrends(today: string, { months = 6 }: { months?: number } = {}): SpendingTrends {
    const current = today.slice(0, 7);
    const day = Number(today.slice(8, 10));
    const list = Array.from({ length: months }, (_, i) => shiftMonth(current, i - months + 1));
    const categories = this.#readonlyCategoryStore.getCategoryNamesInDisplayOrder('expense');

    const perMonth = list.map((m) => {
      const { from, to } = monthBounds(m);
      return this.#getSpendingByCategory(from, to);
    });

    const lastMonth = shiftMonth(current, -1);
    const prevMonth = shiftMonth(current, -2);
    const li = list.indexOf(lastMonth);
    const lastMap =
      li >= 0 ? perMonth[li] : this.#getSpendingByCategory(monthBounds(lastMonth).from, monthBounds(lastMonth).to);
    const prevMap =
      li >= 1 ? perMonth[li - 1] : this.#getSpendingByCategory(monthBounds(prevMonth).from, monthBounds(prevMonth).to);
    // The three complete months before last month, for a "usual" level.
    const avgMaps = [2, 3, 4].map((k) => {
      const { from, to } = monthBounds(shiftMonth(current, -k));
      return this.#getSpendingByCategory(from, to);
    });

    // This month so far vs the same days of last month.
    const lastBounds = monthBounds(lastMonth);
    const lastDays = Number(lastBounds.to.slice(8));
    const sameDay = `${lastMonth}-${String(Math.min(day, lastDays)).padStart(2, '0')}`;
    const soFar = this.#getSpendingByCategory(`${current}-01`, today);
    const lastSoFar = this.#getSpendingByCategory(lastBounds.from, sameDay);

    const rows = categories
      .map((c) => {
        const series = perMonth.map((m) => m.get(c.id) ?? 0);
        const last = lastMap.get(c.id) ?? 0;
        const prev = prevMap.get(c.id) ?? 0;
        const avg = round2(avgMaps.reduce((s, m) => s + (m.get(c.id) ?? 0), 0) / avgMaps.length);
        return {
          id: c.id,
          name: c.name,
          series,
          last_month: last,
          prev_month: prev,
          usual: avg,
          change_pct: prev > 0 ? Math.round(((last - prev) / prev) * 100) : null,
          so_far: soFar.get(c.id) ?? 0,
          last_so_far: lastSoFar.get(c.id) ?? 0,
        };
      })
      .filter((r) => r.series.some((v) => v !== 0) || r.last_month || r.prev_month);

    const callouts: TrendCallout[] = [];
    for (const r of rows) {
      const c = compare(r.name, r.last_month, r.prev_month);
      if (c) {
        const x = { ...c, name: r.name, now: r.last_month, before: r.prev_month };
        callouts.push({
          period: 'last_month',
          category_id: r.id,
          name: r.name,
          direction: c.direction,
          pct: c.pct,
          diff: round2(c.diff),
          text: `In ${monthName(lastMonth)} you spent ${phrase(x)} than in ${monthName(prevMonth)}.`,
        });
      }
      // Early in the month there's too little to compare.
      if (day >= 7) {
        const s = compare(r.name, r.so_far, r.last_so_far);
        if (s) {
          const x = { ...s, name: r.name, now: r.so_far, before: r.last_so_far };
          callouts.push({
            period: 'so_far',
            category_id: r.id,
            name: r.name,
            direction: s.direction,
            pct: s.pct,
            diff: round2(s.diff),
            text: `So far this month: ${phrase(x)} than by this point last month.`,
          });
        }
      }
    }
    callouts.sort(
      (a, b) => (a.period === b.period ? 0 : a.period === 'so_far' ? -1 : 1) || Math.abs(b.diff) - Math.abs(a.diff),
    );

    const total = (map: Map<number, number>) => round2([...map.values()].reduce((s, v) => s + v, 0));
    return {
      today,
      months: list,
      totals: perMonth.map(total),
      last_month: lastMonth,
      prev_month: prevMonth,
      so_far: { through: today, compare_through: sameDay, total: total(soFar), last_total: total(lastSoFar) },
      categories: rows.sort((a, b) => b.last_month - a.last_month),
      callouts: callouts.slice(0, 8),
    };
  }
}
