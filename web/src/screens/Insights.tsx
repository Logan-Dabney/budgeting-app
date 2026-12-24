import { useContext, useState } from 'react';
import type { ComponentProps } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { CardError } from '../components/CardError.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { Bar } from '../components/Bar.tsx';
import { LineChart } from '../components/LineChart.tsx';
import { GoalSheet } from '../components/GoalSheet.tsx';
import Trends from './Trends.tsx';
import Debt from './Debt.tsx';
import Ask from './Ask.tsx';
import Investments from './Investments.tsx';
import BillCalendar from './BillCalendar.tsx';
import Paychecks from './Paychecks.tsx';
import Taxes from './Taxes.tsx';
import Retirement from './Retirement.tsx';
import { dayLabel, daysAgo, shortDate } from '../utils/dates.ts';
import { fmt, fmt0 } from '../utils/format.ts';
import { PeopleContext } from '../hooks/usePerson.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import { AccountsAdded } from '../components/AccountsAdded.tsx';
import { WentPrivate } from '../components/WentPrivate.tsx';
import { INSIGHT_VIEWS } from '../constants.ts';

// GET /api/digest: the last week in short.
type Digest = {
  week: { from: string; to: string };
  headline: string;
  top_categories: { name: string; amount: number }[];
  unusual: { name: string; date: string; amount: number; reason: string }[];
  ahead_of_pace: { name: string; percent: number }[];
  price_increases: { name: string; from: number; to: number }[];
  bills_paid: { name: string; amount: number }[];
  still_owed: { owed_by: string; name: string; amount: number; date: string }[];
};

// GET /api/forecast: the checking balance day by day until the next paycheck.
type CashForecast = {
  accounts: string[];
  start_balance: number;
  payday: { date: string; name: string; amount: number } | null;
  end_date: string;
  daily_spend: number;
  bills_total: number;
  events: { date: string; name: string; amount: number; type: 'bill' | 'card' | 'income' }[];
  points: { date: string; balance: number }[];
  low: { date: string; balance: number };
  end_balance: number;
};

// A bill or paycheck that repeats, in GET /api/recurring.
type RecurringItem = {
  key: string;
  name: string;
  cadence_label: string;
  amount: number;
  variable: boolean;
  next_date: string;
  overdue: boolean;
  days_until: number;
  price_change: { from: number; to: number; on: string } | null;
};

// GET /api/recurring.
type RecurringSummary = {
  bills: RecurringItem[];
  income: RecurringItem[];
  monthly_total: number;
};

// A savings goal in GET /api/goals, with its pace.
type Goal = {
  id: number;
  name: string;
  target_amount: number | null;
  saved_amount: number;
  target_date: string | null;
  is_emergency_fund: number;
  monthly_needed: number | null;
  from_month_end: number;
  done: boolean;
};

// GET /api/net-worth: net worth now, the daily snapshots, and the change since the first.
type NetWorthHistory = {
  current: {
    cash: number;
    investments: number;
    other_assets: number;
    liabilities: number;
    home_value: number;
    home_equity: number | null;
  };
  points: { date: string; net_worth: number }[];
  change: number;
  since: string | null;
  accounts_added: { name: string; date: string }[];
  went_private?: { person: string; date: string }[];
};

const inDays = (n: number) => (n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

export default function Insights({ params, navigate }: { params: URLSearchParams; navigate: Navigate }) {
  const view = INSIGHT_VIEWS.some((v) => v.id === params?.get('view')) ? params.get('view') : 'overview';
  return (
    <>
      <Header title="Insights" />
      <div className="segmented wide views" role="tablist" aria-label="Insights">
        {INSIGHT_VIEWS.map((v) => (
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
          <ForecastCard navigate={navigate} />
          <BillsCard navigate={navigate} />
          <GoalsCard />
          <NetWorthCard navigate={navigate} />
        </>
      )}
      {view === 'bills' && <Bills params={params} navigate={navigate} />}
      {view === 'trends' && <Trends navigate={navigate} />}
      {view === 'invest' && <Investments navigate={navigate} />}
      {view === 'retire' && <Retirement navigate={navigate} />}
      {view === 'debt' && <Debt navigate={navigate} />}
      {view === 'taxes' && <Taxes />}
      {view === 'ask' && <Ask />}
    </>
  );
}

// The month calendar, or what each paycheck covers (by=paycheck).
function Bills({ params, navigate }: { params: URLSearchParams; navigate: Navigate }) {
  const byPaycheck = params?.get('by') === 'paycheck';
  return (
    <>
      <div className="segmented wide by-paycheck" role="group" aria-label="Show bills">
        <button
          aria-pressed={!byPaycheck}
          className={byPaycheck ? '' : 'on'}
          onClick={() => navigate('insights', { view: 'bills' })}
        >
          Calendar
        </button>
        <button
          aria-pressed={byPaycheck}
          className={byPaycheck ? 'on' : ''}
          onClick={() => navigate('insights', { view: 'bills', by: 'paycheck' })}
        >
          By paycheck
        </button>
      </div>
      {byPaycheck ? <Paychecks /> : <BillCalendar params={params} />}
    </>
  );
}

function WeekCard() {
  const { data: d, error, reload } = useApi<Digest>(() => api('/digest'), []);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!d) return <LoadingRows label="Loading this week" />;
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
      {d.still_owed.length > 0 && (
        <div className="flags">
          <h3>Still owed to you</h3>
          <ul>
            {d.still_owed.map((o, i) => (
              <li key={i}>
                <strong>{o.owed_by}</strong> {fmt(o.amount)} for {o.name}, {daysAgo(o.date)}
              </li>
            ))}
          </ul>
          <a href="#/budget?owed=all">See them on Budget</a>
        </div>
      )}
      {d.bills_paid.length > 0 && (
        <p className="muted small">Bills paid: {d.bills_paid.map((b) => `${b.name} ${fmt0(b.amount)}`).join(', ')}.</p>
      )}
      <p className="muted small">A summary like this is sent every Sunday evening.</p>
    </section>
  );
}

/** For who has accounts only they see: that a card doesn't count them, or its numbers look wrong. */
export function LeavesOutPrivate() {
  const people = useContext(PeopleContext);
  const { data } = useApi<{ private_from?: string | null }[]>(
    () => (people.length > 1 ? api('/accounts') : Promise.resolve([])),
    [people.length],
  );
  if (!data?.some((a) => a.private_from)) return null;
  return <p className="muted small">Leaves out accounts only you see.</p>;
}

function ForecastCard({ navigate }: { navigate: Navigate }) {
  const { data: f, error, reload } = useApi<CashForecast>(() => api('/forecast'), []);
  if (error) return <CardError title="Cash until payday" error={error} onRetry={reload} />;
  if (!f) return <LoadingRows label="Loading cash until payday" />;
  if (f.accounts.length === 0)
    return (
      <div className="note">
        No checking account yet, so there’s no balance to look ahead with.{' '}
        <a href="#/settings/accounts?from=insights">Add accounts</a>
        <LeavesOutPrivate />
      </div>
    );
  const points = f.points.map((p) => ({ y: p.balance, label: shortDate(p.date) }));
  const tight = f.low.balance < 200;
  const negative = f.low.balance < 0;
  return (
    <section className="card">
      <div className="row-head">
        <h2>{f.payday ? 'Cash until payday' : 'Cash ahead'}</h2>
        <span className="muted small">{f.payday ? `${shortDate(f.payday.date)} payday` : 'next 2 weeks'}</span>
      </div>
      <LeavesOutPrivate />
      {negative && <p className="note error">Checking could go below $0 on {dayLabel(f.low.date)}.</p>}
      <LineChart
        points={points}
        format={fmt0}
        label="Projected checking balance"
        zeroLine
        height={110}
        defaultIndex={0}
      />
      <div className="stats three">
        <div>
          <span className="label">Now</span>
          <strong>{fmt0(f.start_balance)}</strong>
        </div>
        <div>
          <span className="label">Lowest, {shortDate(f.low.date)}</span>
          <strong className={tight ? 'neg' : ''}>{fmt0(f.low.balance)}</strong>
        </div>
        <div>
          <span className="label">{f.payday ? 'After payday' : `On ${shortDate(f.end_date)}`}</span>
          <strong>{fmt0(f.end_balance)}</strong>
        </div>
      </div>
      <p className="muted small">
        {fmt0(f.bills_total)} in {f.events.some((e) => e.type === 'card') ? 'bills and card payments' : 'bills'}{' '}
        {f.payday ? 'through payday' : 'by then'}
        {f.daily_spend >= 1 && `, plus about ${fmt0(f.daily_spend)} a day of everyday spending`}.
        {tight && ` Your balance gets low${f.payday ? ' before payday' : ''}, so watch the extras.`}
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
      <button className="secondary cal-open" onClick={() => navigate('insights', { view: 'bills', by: 'paycheck' })}>
        See what each paycheck covers
      </button>
    </section>
  );
}

function BillsCard({ navigate }: { navigate: Navigate }) {
  const { data, error, reload } = useApi<RecurringSummary>(() => api('/recurring'), []);
  if (error) return <CardError title="Bills and subscriptions" error={error} onRetry={reload} />;
  if (!data) return <LoadingRows label="Loading bills and subscriptions" />;
  const increases = data.bills.filter(
    (b): b is RecurringItem & { price_change: NonNullable<RecurringItem['price_change']> } => b.price_change != null,
  );
  return (
    <section className="card">
      <div className="row-head">
        <h2>Bills and subscriptions</h2>
        <span className="muted small">{fmt0(data.monthly_total)}/mo</span>
      </div>
      {data.bills.length === 0 && (
        <p className="muted small">None found yet. Bills show up once they've repeated a few times.</p>
      )}
      <LeavesOutPrivate />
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
  const goals = useApi<Goal[]>(() => api('/goals'), []);
  const [editing, setEditing] = useState<ComponentProps<typeof GoalSheet>['goal'] | null>(null);
  const [error, setError] = useError();
  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    }
  };

  if (goals.error) return <CardError title="Savings goals" error={goals.error} onRetry={goals.reload} />;
  if (!goals.data) return <LoadingRows label="Loading savings goals" />;
  return (
    <section className="card">
      <div className="row-head">
        <h2>Savings goals</h2>
        <button className="link" onClick={() => setEditing({})}>
          Add
        </button>
      </div>
      <ErrorNote error={editing ? null : error} />
      <ul className="list">
        {goals.data.map((g) => (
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
              {g.target_amount != null && g.target_amount > 0 && <Bar value={g.saved_amount} max={g.target_amount} />}
              <div className="cat-sub muted">
                {g.done
                  ? 'Reached. Nice work.'
                  : g.monthly_needed && g.target_date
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
          error={error}
          onClose={() => {
            setError(null);
            setEditing(null);
          }}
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
              : undefined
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
  const { data, error, reload } = useApi<NetWorthHistory>(() => api(`/net-worth?days=${days}`), [days]);
  if (error) return <CardError title="Net worth" error={error} onRetry={reload} />;
  if (!data) return <LoadingRows label="Loading net worth" />;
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
      <AccountsAdded accounts={data.accounts_added} />
      <WentPrivate accounts={data.went_private} />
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
          <strong className={c.liabilities > 0 ? 'neg' : ''}>{fmt0(-c.liabilities)}</strong>
        </li>
      </ul>
      {c.home_equity != null && (
        <p className="muted small">Home equity: {fmt0(c.home_equity)} (your home's value minus the mortgage)</p>
      )}
    </section>
  );
}
