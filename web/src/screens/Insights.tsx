import { useEffect, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { Bar } from '../components/Bar.tsx';
import { LineChart } from '../components/LineChart.tsx';
import { AlertsBell } from '../components/AlertsBell.tsx';
import { GoalSheet } from '../components/GoalSheet.tsx';
import Trends from './Trends.tsx';
import Debt from './Debt.tsx';
import Ask from './Ask.tsx';
import Investments from './Investments.tsx';
import BillCalendar from './BillCalendar.tsx';
import Taxes from './Taxes.tsx';
import Retirement from './Retirement.tsx';
import { dayLabel, shortDate } from '../utils/dates.ts';
import { fmt, fmt0 } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';

const VIEWS = [
  { id: 'overview', label: 'Overview' },
  { id: 'bills', label: 'Bills' },
  { id: 'trends', label: 'Trends' },
  { id: 'invest', label: 'Invest' },
  { id: 'retire', label: 'Retire' },
  { id: 'debt', label: 'Debt' },
  { id: 'taxes', label: 'Taxes' },
  { id: 'ask', label: 'Ask' },
];

const inDays = (n: number) => (n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

export default function Insights({ params, navigate }: { params: URLSearchParams; navigate: Navigate }) {
  const view = VIEWS.some((v) => v.id === params?.get('view')) ? params.get('view') : 'overview';
  // The views scroll sideways on a phone; keep the open one in sight.
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [view]);
  return (
    <>
      <Header title="Insights">
        <AlertsBell />
      </Header>
      <div className="segmented wide views" role="tablist" aria-label="Insights" ref={tabs}>
        {VIEWS.map((v) => (
          <button
            key={v.id}
            role="tab"
            aria-selected={view === v.id}
            className={view === v.id ? 'on' : ''}
            onClick={() => navigate('insights', v.id === 'overview' ? undefined : { view: v.id })}
          >
            {v.label}
          </button>
        ))}
      </div>
      {view === 'overview' && (
        <>
          <WeekCard />
          <ForecastCard />
          <BillsCard navigate={navigate} />
          <GoalsCard />
          <NetWorthCard navigate={navigate} />
        </>
      )}
      {view === 'bills' && <BillCalendar params={params} />}
      {view === 'trends' && <Trends navigate={navigate} />}
      {view === 'invest' && <Investments navigate={navigate} />}
      {view === 'retire' && <Retirement navigate={navigate} />}
      {view === 'debt' && <Debt navigate={navigate} />}
      {view === 'taxes' && <Taxes />}
      {view === 'ask' && <Ask />}
    </>
  );
}

function WeekCard() {
  const { data: d, error, reload } = useApi(() => api('/digest'), []);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!d) return null;
  return (
    <section className="card">
      <div className="row-head">
        <h2>This week</h2>
        <span className="muted small">
          {shortDate(d.week.from)} to {shortDate(d.week.to)}
        </span>
      </div>
      <p className="lead">{d.headline}</p>
      {d.top_categories.length > 0 && (
        <ul className="list tight">
          {d.top_categories.map((c) => (
            <li key={c.name} className="acct">
              <span>{c.name}</span>
              <strong>{fmt(c.amount)}</strong>
            </li>
          ))}
        </ul>
      )}
      {(d.unusual.length > 0 || d.ahead_of_pace.length > 0 || d.price_increases.length > 0) && (
        <div className="flags">
          <h3>Worth a look</h3>
          <ul>
            {d.unusual.map((u) => (
              <li key={`${u.name}-${u.date}`}>
                <strong>{u.name}</strong> {fmt(u.amount)}, {u.reason}
              </li>
            ))}
            {d.ahead_of_pace.map((c) => (
              <li key={c.name}>
                <strong>{c.name}</strong> is at {c.percent}% of its budget
              </li>
            ))}
            {d.price_increases.map((p) => (
              <li key={p.name}>
                <strong>{p.name}</strong> went from {fmt(p.from)} to {fmt(p.to)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.bills_paid.length > 0 && (
        <p className="muted small">Bills paid: {d.bills_paid.map((b) => `${b.name} ${fmt0(b.amount)}`).join(', ')}.</p>
      )}
      <p className="muted small">A summary like this is sent every Sunday evening.</p>
    </section>
  );
}

function ForecastCard() {
  const { data: f, error } = useApi(() => api('/forecast'), []);
  if (error || !f || f.accounts.length === 0) return null;
  const points = f.points.map((p) => ({ y: p.balance, label: shortDate(p.date) }));
  const tight = f.low.balance < 200;
  return (
    <section className="card">
      <div className="row-head">
        <h2>Cash until payday</h2>
        <span className="muted small">{f.payday ? `${shortDate(f.payday.date)} payday` : 'next 2 weeks'}</span>
      </div>
      <LineChart points={points} format={fmt0} label="Projected checking balance" zeroLine height={110} />
      <div className="stats three">
        <div>
          <span className="label">Now</span>
          <strong>{fmt0(f.start_balance)}</strong>
        </div>
        <div>
          <span className="label">Lowest</span>
          <strong className={tight ? 'neg' : ''}>{fmt0(f.low.balance)}</strong>
        </div>
        <div>
          <span className="label">After payday</span>
          <strong>{fmt0(f.end_balance)}</strong>
        </div>
      </div>
      <p className="muted small">
        {fmt0(f.bills_total)} in bills before payday, plus about {fmt0(f.daily_spend)} a day of everyday spending.
        {tight && ' Your balance gets low before payday, so watch the extras.'}
      </p>
      {f.events.length > 0 && (
        <details className="more">
          <summary>What's coming out</summary>
          <ul className="list tight">
            {f.events.map((e, i) => (
              <li key={i} className="acct">
                <div>
                  <span>{e.name}</span>
                  <span className="muted small">{dayLabel(e.date)}</span>
                </div>
                <strong className={e.amount > 0 ? 'pos' : ''}>
                  {e.amount > 0 ? `+${fmt(e.amount)}` : fmt(-e.amount)}
                </strong>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function BillsCard({ navigate }: { navigate: Navigate }) {
  const { data, error } = useApi(() => api('/recurring'), []);
  if (error || !data) return null;
  const increases = data.bills.filter((b) => b.price_change);
  return (
    <section className="card">
      <div className="row-head">
        <h2>Bills and subscriptions</h2>
        <span className="muted small">{fmt0(data.monthly_total)}/mo</span>
      </div>
      {data.bills.length === 0 && (
        <p className="muted small">None found yet. Bills show up once they've repeated a few times.</p>
      )}
      {increases.map((b) => (
        <p key={b.key} className="note warn">
          <strong>{b.name}</strong> went up from {fmt(b.price_change.from)} to {fmt(b.price_change.to)} on{' '}
          {shortDate(b.price_change.on)}.
        </p>
      ))}
      <ul className="list tight">
        {data.bills.map((b) => (
          <li key={b.key} className="acct">
            <div>
              <span>{b.name}</span>
              <span className="muted small">
                {b.cadence_label}
                {b.variable ? ', varies' : ''} ·{' '}
                {b.overdue
                  ? `was due ${shortDate(b.next_date)}`
                  : `next ${shortDate(b.next_date)}, ${inDays(b.days_until)}`}
              </span>
            </div>
            <strong>
              {b.variable ? '~' : ''}
              {fmt(b.amount)}
            </strong>
          </li>
        ))}
      </ul>
      {data.income.length > 0 && (
        <p className="muted small">
          Paychecks:{' '}
          {data.income
            .map((i) => `${i.name} ${fmt0(i.amount)} ${i.cadence_label.toLowerCase()}, next ${shortDate(i.next_date)}`)
            .join('; ')}
          .
        </p>
      )}
      {data.bills.length > 0 && (
        <button className="secondary cal-open" onClick={() => navigate('insights', { view: 'bills' })}>
          See them on a calendar
        </button>
      )}
    </section>
  );
}

function GoalsCard() {
  const goals = useApi(() => api('/goals'), []);
  const [editing, setEditing] = useState<ComponentProps<typeof GoalSheet>['goal'] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    }
  };

  return (
    <section className="card">
      <div className="row-head">
        <h2>Savings goals</h2>
        <button className="link" onClick={() => setEditing({})}>
          Add
        </button>
      </div>
      <ErrorNote error={error || goals.error} />
      <ul className="list">
        {goals.data?.map((g) => (
          <li key={g.id}>
            <button className="cat-row" onClick={() => setEditing(g)}>
              <div className="cat-line">
                <span>
                  {g.name}
                  {g.done ? ' ✓' : ''}
                </span>
                <span className="muted">
                  {fmt0(g.saved_amount)}
                  {g.target_amount ? ` of ${fmt0(g.target_amount)}` : ''}
                </span>
              </div>
              {g.target_amount > 0 && <Bar value={g.saved_amount} max={g.target_amount} />}
              <div className="cat-sub muted">
                {g.done
                  ? 'Reached. Nice work.'
                  : g.monthly_needed
                    ? `${fmt0(g.monthly_needed)} a month to reach it by ${shortDate(g.target_date)}`
                    : g.is_emergency_fund && !g.target_amount
                      ? 'Target is set from your spending (see Month end)'
                      : 'No date set: gets whatever is left over each month'}
                {g.from_month_end > 0 ? ` · ${fmt0(g.from_month_end)} from month-end plans` : ''}
              </div>
            </button>
          </li>
        ))}
      </ul>
      <p className="muted small">Month end suggests how much of your leftover to put toward each goal.</p>
      {editing && (
        <GoalSheet
          goal={editing}
          onClose={() => setEditing(null)}
          onSave={(body) =>
            run(async () => {
              await api(editing.id ? `/goals/${editing.id}` : '/goals', { method: editing.id ? 'PUT' : 'POST', body });
              setEditing(null);
              await goals.reload();
            })
          }
          onDelete={
            editing.id && !editing.is_emergency_fund
              ? () =>
                  run(async () => {
                    await api(`/goals/${editing.id}`, { method: 'DELETE' });
                    setEditing(null);
                    await goals.reload();
                  })
              : null
          }
        />
      )}
    </section>
  );
}

const RANGES = [
  { id: 90, label: '3M' },
  { id: 180, label: '6M' },
  { id: 365, label: '1Y' },
  { id: 3650, label: 'All' },
];

function NetWorthCard({ navigate }: { navigate: Navigate }) {
  const [days, setDays] = useState(180);
  const { data, error } = useApi(() => api(`/net-worth?days=${days}`), [days]);
  if (error || !data) return null;
  const points = data.points.map((p) => ({ y: p.net_worth, label: shortDate(p.date) }));
  const c = data.current;
  return (
    <section className="card">
      <div className="row-head">
        <h2>Net worth</h2>
        <div className="segmented" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <button
              key={r.id}
              className={days === r.id ? 'on' : ''}
              onClick={() => setDays(r.id)}
              aria-pressed={days === r.id}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      {points.length > 1 ? (
        <LineChart points={points} format={fmt0} label="Net worth over time" />
      ) : (
        <p className="muted small">The chart fills in day by day once your accounts are linked.</p>
      )}
      {data.since && (
        <p className={data.change >= 0 ? 'pos small' : 'neg small'}>
          {data.change >= 0 ? '+' : '−'}
          {fmt0(Math.abs(data.change))} since {shortDate(data.since)}
        </p>
      )}
      <ul className="list tight">
        <li className="acct">
          <span>Cash</span>
          <strong>{fmt0(c.cash)}</strong>
        </li>
        <li>
          <button className="acct as-button" onClick={() => navigate('insights', { view: 'invest' })}>
            <span>
              Investments{' '}
              <span className="link-arrow" aria-hidden="true">
                ›
              </span>
            </span>
            <strong>{fmt0(c.investments)}</strong>
          </button>
        </li>
        {c.home_value > 0 && (
          <li className="acct">
            <span>Home</span>
            <strong>{fmt0(c.home_value)}</strong>
          </li>
        )}
        {c.other_assets - (c.home_value || 0) !== 0 && (
          <li className="acct">
            <span>Other</span>
            <strong>{fmt0(c.other_assets - (c.home_value || 0))}</strong>
          </li>
        )}
        <li className="acct">
          <span>Cards and loans</span>
          <strong className="neg">−{fmt0(c.liabilities)}</strong>
        </li>
      </ul>
      {c.home_equity != null && (
        <p className="muted small">Home equity: {fmt0(c.home_equity)} (your home's value minus the mortgage)</p>
      )}
    </section>
  );
}
