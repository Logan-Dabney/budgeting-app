import { useState } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { Empty } from '../components/Empty.tsx';
import { MonthAxis, MonthBars, barHeight, barLabel } from '../components/MonthBars.tsx';
import { latestReviewYear, monthLabel } from '../utils/dates.ts';
import { fmt0 } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';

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
          aria-label={`${name}, ${barLabel(months[i], i === values.length - 1)}: ${fmt0(v)}`}
          onClick={() => onOpen(months[i])}
        >
          <span className={i === values.length - 1 ? 'mini-bar partial' : 'mini-bar'} style={barHeight(v, max)} />
        </button>
      ))}
    </div>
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
  const [picked, setPicked] = useState<string | null>(null);
  const { data: t, error, reload } = useApi<SpendingTrends>(() => api(`/trends?months=${months}`), [months]);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!t) return <LoadingRows label="Loading trends" rows={5} />;
  const hasData = t.totals.some((v) => v > 0);
  const year = latestReviewYear();

  return (
    <>
      {hasData && (
        <button className="secondary report-link" onClick={() => navigate('year', { year })}>
          See your {year} in review
        </button>
      )}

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
            {/* The picked month stays while it is in range; otherwise last month. */}
            <MonthBars
              values={t.totals}
              months={t.months}
              shown={[picked, t.last_month].find((m) => m && t.months.includes(m)) ?? t.months[t.months.length - 1]}
              onPick={setPicked}
              lastIsPartial
            />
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
