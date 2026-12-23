import { useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { Empty } from '../components/Empty.tsx';
import { monthLabel } from '../utils/dates.ts';
import { fmt0 } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';

const short = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' });
};

// GET /api/trends?months=: spending month by month, per category, and what changed.
type SpendingTrends = {
  months: string[];
  totals: number[];
  last_month: string;
  last_month_from_funds: number;
  so_far: { total: number; last_total: number; from_funds: number };
  categories: {
    id: number;
    name: string;
    series: number[];
    last_month: number;
    usual: number;
    change_pct: number | null;
  }[];
  callouts: { category_id: number; direction: string; text: string }[];
};

// A bar's height, as a share of the tallest bar (never under 2%, so a $0 month still shows).
const barHeight = (value: number, max: number) => ({ height: `${Math.max(2, (value / max) * 100)}%` });

// A bar's month in words. The last one isn't over.
const barLabel = (months: string[], i: number) => `${monthLabel(months[i])}${i === months.length - 1 ? ' so far' : ''}`;

// A category's months, the current one lighter (it isn't over). Tapping a bar opens that month.
function CategoryBars({
  name,
  values,
  months,
  onOpen,
}: {
  name: string;
  values: number[];
  months: string[];
  onOpen: (month: string) => void;
}) {
  const max = Math.max(...values, 1);
  return (
    <div className="mini-bars touching" style={{ height: 44 }} role="group" aria-label={`${name} by month`}>
      {values.map((v, i) => (
        <button
          key={months[i]}
          type="button"
          className="mini-bar-col"
          aria-label={`${name}, ${barLabel(months, i)}: ${fmt0(v)}`}
          onClick={() => onOpen(months[i])}
        >
          <span className={i === values.length - 1 ? 'mini-bar partial' : 'mini-bar'} style={barHeight(v, max)} />
        </button>
      ))}
    </div>
  );
}

// The months under a row of bars, whose labels already name them. At 12M every other name fits.
function MonthAxis({ months }: { months: string[] }) {
  return (
    <div className="mini-axis muted small" aria-hidden="true">
      {months.map((m, i) => (
        <span key={m}>{months.length > 6 && (months.length - 1 - i) % 2 ? '' : short(m)}</span>
      ))}
    </div>
  );
}

// The total spending chart. As in LineChart, a readout above the bars shows one month, so a
// phone can read the amounts too. The bars are a radio group: tap or click a bar, or move with
// the arrow keys, Home and End. The picked month stays while it is in range; otherwise the readout
// shows defaultMonth (else the last bar).
function MonthBars({
  values,
  months,
  defaultMonth,
  height,
}: {
  values: number[];
  months: string[];
  defaultMonth: string;
  height: number;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const bars = useRef<(HTMLButtonElement | null)[]>([]);
  const max = Math.max(...values, 1);
  const last = values.length - 1;
  const shown = [picked, defaultMonth].map((m) => months.indexOf(m ?? '')).find((i) => i >= 0) ?? last;
  const pick = (i: number) => {
    setPicked(months[i]);
    bars.current[i]?.focus();
  };
  // Arrows move one bar and wrap round, as in any radio group; Home and End go to either end.
  const onKeyDown = (e: KeyboardEvent) => {
    const before = shown === 0 ? last : shown - 1;
    const after = shown === last ? 0 : shown + 1;
    const keys: Partial<Record<string, number>> = {
      ArrowLeft: before,
      ArrowUp: before,
      ArrowRight: after,
      ArrowDown: after,
      Home: 0,
      End: last,
    };
    const to = keys[e.key];
    if (to === undefined) return;
    e.preventDefault();
    pick(to);
  };
  return (
    <figure className="chart">
      <figcaption className="chart-readout">
        <strong>{fmt0(values[shown])}</strong>
        <span className="muted small">{barLabel(months, shown)}</span>
      </figcaption>
      <div
        className="mini-bars"
        style={{ height }}
        role="radiogroup"
        aria-label="Spending by month"
        onKeyDown={onKeyDown}
      >
        {values.map((v, i) => (
          <button
            key={months[i]}
            ref={(el) => {
              bars.current[i] = el;
            }}
            type="button"
            className="mini-bar-col"
            role="radio"
            aria-label={`${barLabel(months, i)}: ${fmt0(v)}`}
            aria-checked={i === shown}
            tabIndex={i === shown ? 0 : -1}
            onClick={() => setPicked(months[i])}
          >
            <span className={i === last ? 'mini-bar partial' : 'mini-bar'} style={barHeight(v, max)} />
          </button>
        ))}
      </div>
    </figure>
  );
}

const fromFunds = (n: number) => (n > 0 ? ` (${fmt0(n)} of it from sinking funds)` : '');

// 6 or 12, kept while the app is open: Back from a month you tapped shows the same bars.
let monthsShown = 6;

export default function Trends({ navigate }: { navigate: Navigate }) {
  const [months, setMonths] = useState(monthsShown);
  const showMonths = (m: number) => {
    monthsShown = m;
    setMonths(m);
  };
  const { data: t, error, reload } = useApi<SpendingTrends>(() => api(`/trends?months=${months}`), [months]);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!t) return <LoadingRows label="Loading trends" rows={5} />;
  const hasData = t.totals.some((v) => v > 0);

  return (
    <>
      {t.callouts.length > 0 && (
        <section className="card">
          <h2>What changed</h2>
          <ul className="callouts">
            {t.callouts.map((c, i) => (
              <li key={i} className={c.direction === 'up' ? 'up' : 'down'}>
                <span className="arrow" aria-hidden="true">
                  {c.direction === 'up' ? '▲' : '▼'}
                </span>
                <button className="as-link" onClick={() => navigate('activity', { category_id: c.category_id })}>
                  {c.text}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card">
        <div className="row-head">
          <h2>Total spending</h2>
          <div className="segmented" role="group" aria-label="Months shown">
            {[6, 12].map((m) => (
              <button
                key={m}
                className={months === m ? 'on' : ''}
                onClick={() => showMonths(m)}
                aria-pressed={months === m}
              >
                {m}M
              </button>
            ))}
          </div>
        </div>
        {hasData ? (
          <>
            <MonthBars values={t.totals} months={t.months} defaultMonth={t.last_month} height={90} />
            <MonthAxis months={t.months} />
            <p className="muted small">
              {monthLabel(t.last_month)}: {fmt0(t.totals[t.months.indexOf(t.last_month)] ?? 0)}
              {fromFunds(t.last_month_from_funds)}. This month so far: {fmt0(t.so_far.total)}
              {fromFunds(t.so_far.from_funds)}, vs {fmt0(t.so_far.last_total)} by this point last month.
              {(t.last_month_from_funds > 0 || t.so_far.from_funds > 0) &&
                ' Budget and the monthly report leave out what sinking funds pay.'}
            </p>
          </>
        ) : (
          <Empty>Trends show up once you have a month or two of transactions.</Empty>
        )}
      </section>

      {hasData && (
        <section className="card">
          <h2>By category</h2>
          <p className="muted small">
            Last month vs the month before. The faded bar is this month so far. Tap a bar to see that month's
            transactions.
          </p>
          <ul className="list">
            {t.categories.map((c) => (
              <li key={c.id}>
                <button className="cat-row" onClick={() => navigate('activity', { category_id: c.id })}>
                  <div className="cat-line">
                    <span>{c.name}</span>
                    <span>
                      {fmt0(c.last_month)}
                      {c.change_pct !== null && c.change_pct !== 0 && (
                        <span className={c.change_pct > 0 ? 'neg small' : 'pos small'}>
                          {' '}
                          {c.change_pct > 0 ? '+' : ''}
                          {c.change_pct}%
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="cat-sub muted">Usually about {fmt0(c.usual)} a month</div>
                </button>
                <CategoryBars
                  name={c.name}
                  values={c.series}
                  months={t.months}
                  onOpen={(month) => navigate('activity', { category_id: c.id, month })}
                />
                <MonthAxis months={t.months} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
