import { useState } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { ErrorNote } from '../components/ErrorNote.tsx';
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
  so_far: { total: number; last_total: number };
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

// Tiny bar chart: one bar per month, the current month lighter (it isn't over).
function Bars({ values, labels, height = 44 }: { values: number[]; labels: string[]; height?: number }) {
  const max = Math.max(...values, 1);
  return (
    <div className="mini-bars" style={{ height }} aria-hidden="true">
      {values.map((v, i) => (
        <div key={i} className="mini-bar-col" title={`${labels[i]}: ${fmt0(v)}`}>
          <div className={i === values.length - 1 ? 'mini-bar partial' : 'mini-bar'} style={barHeight(v, max)} />
        </div>
      ))}
    </div>
  );
}

// The total spending chart. As in LineChart, a readout above the bars shows one month, so a
// phone can read the amounts too. Each bar is a button: tap, click or focus it to read its month.
// Trends keys it by its months, so another range starts from defaultMonth (else the last) again.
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
  const [picked, setPicked] = useState<number | null>(null);
  const max = Math.max(...values, 1);
  const last = values.length - 1;
  const start = months.indexOf(defaultMonth);
  const shown = picked ?? (start >= 0 ? start : last);
  const label = (i: number) => `${monthLabel(months[i])}${i === last ? ' so far' : ''}`;
  return (
    <figure className="chart">
      <figcaption className="chart-readout">
        <strong>{fmt0(values[shown])}</strong>
        <span className="muted small">{label(shown)}</span>
      </figcaption>
      <div className="mini-bars" style={{ height }} role="group" aria-label="Spending by month">
        {values.map((v, i) => (
          <button
            key={i}
            type="button"
            className="mini-bar-col"
            aria-label={`${label(i)}: ${fmt0(v)}`}
            aria-pressed={i === shown}
            onClick={() => setPicked(i)}
            onFocus={() => setPicked(i)}
          >
            <span className={i === last ? 'mini-bar partial' : 'mini-bar'} style={barHeight(v, max)} />
          </button>
        ))}
      </div>
    </figure>
  );
}

export default function Trends({ navigate }: { navigate: Navigate }) {
  const [months, setMonths] = useState(6);
  const { data: t, error, reload } = useApi<SpendingTrends>(() => api(`/trends?months=${months}`), [months]);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!t) return null;
  const labels = t.months.map(short);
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
                onClick={() => setMonths(m)}
                aria-pressed={months === m}
              >
                {m}M
              </button>
            ))}
          </div>
        </div>
        {hasData ? (
          <>
            <MonthBars
              key={t.months.join()}
              values={t.totals}
              months={t.months}
              defaultMonth={t.last_month}
              height={90}
            />
            <div className="mini-axis muted small">
              {labels.map((l, i) => (
                <span key={i}>{l}</span>
              ))}
            </div>
            <p className="muted small">
              {monthLabel(t.last_month)}: {fmt0(t.totals[t.months.indexOf(t.last_month)] ?? 0)}. This month so far:{' '}
              {fmt0(t.so_far.total)}, vs {fmt0(t.so_far.last_total)} by this point last month.
            </p>
          </>
        ) : (
          <Empty>Trends show up once you have a month or two of transactions.</Empty>
        )}
      </section>

      {hasData && (
        <section className="card">
          <h2>By category</h2>
          <p className="muted small">Last month vs the month before. The faded bar is this month so far.</p>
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
                  <Bars values={c.series} labels={labels} />
                  <div className="cat-sub muted">Usually about {fmt0(c.usual)} a month</div>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
