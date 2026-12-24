import { useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { Navigate } from '../App.tsx';
import { WentPrivate } from '../components/WentPrivate.tsx';
import { api } from '../api/client.ts';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { CardError } from '../components/CardError.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { LineChart } from '../components/LineChart.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { fmt, fmt0, signedMoney } from '../utils/format.ts';
import { shortDate } from '../utils/dates.ts';
import { useApi } from '../hooks/useApi.ts';

// One color per asset class, used by the donut, the legend and the ticker bubbles.
const CLASS_COLORS: Record<string, string> = {
  stocks: '#6c4df6',
  etfs: '#ff7ab6',
  funds: '#3d9bff',
  bonds: '#f2b630',
  crypto: '#ff8a3d',
  options: '#14b8a6',
  cash: '#b3acd9',
  other: '#8d86b5',
};
const RANGES = [
  { id: 90, label: '3M' },
  { id: 180, label: '6M' },
  { id: 365, label: '1Y' },
  { id: 3650, label: 'All' },
];

// A holding in GET /api/investments.
interface Holding {
  security_id: string;
  account_id: string;
  account_name: string;
  name: string | null;
  ticker: string | null;
  asset_class: string;
  quantity: number | null;
  price: number | null;
  value: number;
  cost_basis: number | null;
  avg_cost: number | null;
  gain: number | null;
  gain_pct: number | null;
  weight_pct: number;
}

// One slice of the allocation donut.
interface Allocation {
  id: string;
  label: string;
  value: number;
  pct: number;
}

// A buy, sell, dividend or transfer in the investment accounts.
interface InvestmentActivity {
  id: number;
  date: string;
  name: string;
  type: string;
  subtype: string | null;
  ticker: string | null;
  quantity: number | null;
  amount: number;
  account_name: string;
}

// null (a holding with no cost basis has a gain but no percent) shows as +0.0%.
const signedPct = (n: number | null) => `${(n ?? 0) >= 0 ? '+' : '−'}${Math.abs(n ?? 0).toFixed(1)}%`;
const shares = (q: number | null) => (q == null ? '' : Number(q.toFixed(q < 1 ? 6 : 4)).toString());

export default function Investments({ navigate }: { navigate: Navigate }) {
  const { data, error, reload } = useApi(() => api('/investments'), []);
  const [selected, setSelected] = useState<Holding | null>(null);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!data) return <LoadingRows label="Loading investments" rows={5} />;

  if (data.accounts.length === 0) {
    return (
      <section className="card invest-empty">
        <span className="invest-empty-icon" aria-hidden="true">
          📈
        </span>
        <h2>No investments yet</h2>
        <p className="muted">
          Link Robinhood (or any brokerage) to see your holdings, gains, allocation and dividends here.
        </p>
        <button className="primary" onClick={() => navigate('settings/accounts', { from: 'insights', back: 'invest' })}>
          Link a brokerage
        </button>
      </section>
    );
  }

  return (
    <>
      <section className="hero">
        <span className="label">Invested</span>
        <strong>{fmt(data.total)}</strong>
        <div className="hero-pills">
          {data.has_cost_basis && (
            <span className="hero-pill">
              {data.gain >= 0 ? '▲' : '▼'} {signedMoney(data.gain, fmt0)}
              <b>{signedPct(data.gain_pct)}</b>
            </span>
          )}
          {data.income.dividends_ytd > 0 && (
            <span className="hero-pill">
              Dividends this year<b>{fmt(data.income.dividends_ytd)}</b>
            </span>
          )}
        </div>
      </section>

      <HistoryCard />
      <AllocationCard
        allocation={data.allocation}
        count={data.holdings.filter((h: Holding) => h.asset_class !== 'cash').length}
      />
      <HoldingsCard holdings={data.holdings} total={data.total} onSelect={setSelected} />
      <IncomeCard income={data.income} activity={data.activity} />
      {data.accounts.length > 1 && <AccountsCard accounts={data.accounts} />}

      <p className="muted small center">
        Gains are against what you paid, from your brokerage.
        {!data.has_cost_basis && ' Your brokerage hasn’t shared cost basis yet, so gains are hidden.'}
      </p>

      {selected && <HoldingSheet holding={selected} onClose={() => setSelected(null)} />}
    </>
  );
}

function HistoryCard() {
  const [days, setDays] = useState(180);
  const { data, error, reload } = useApi(() => api(`/investments/history?days=${days}`), [days]);
  if (error) return <CardError title="Over time" error={error} onRetry={reload} />;
  if (!data) return <LoadingRows label="Loading investments over time" />;
  const points = data.points.map((p: { date: string; value: number }) => ({ y: p.value, label: shortDate(p.date) }));
  return (
    <section className="card">
      <div className="row-head">
        <h2>Over time</h2>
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
        <LineChart points={points} format={fmt0} label="Investments over time" />
      ) : (
        <p className="muted small">The chart fills in day by day after your brokerage syncs.</p>
      )}
      {data.since && (
        <p className={data.change >= 0 ? 'pos small' : 'neg small'}>
          {signedMoney(data.change, fmt0)} since {shortDate(data.since)}{' '}
          <span className="muted">(includes money you added)</span>
        </p>
      )}
      <WentPrivate accounts={data.went_private} what="This line" />
    </section>
  );
}

// A donut, one arc per asset class, that sweeps in like the budget ring.
function Donut({ allocation, children }: { allocation: Allocation[]; children: ReactNode }) {
  const r = 46,
    c = 2 * Math.PI * r,
    gap = allocation.length > 1 ? 3 : 0;
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setDrawn(1));
    return () => cancelAnimationFrame(id);
  }, []);
  let offset = 0;
  return (
    <div className="donut" role="img" aria-label={allocation.map((a) => `${a.label} ${Math.round(a.pct)}%`).join(', ')}>
      <svg viewBox="0 0 112 112">
        <circle className="track" cx="56" cy="56" r={r} />
        {allocation.map((a) => {
          const len = Math.max(0, (Math.max(a.pct, 0) / 100) * c - gap);
          const arc = (
            <circle
              key={a.id}
              cx="56"
              cy="56"
              r={r}
              stroke={CLASS_COLORS[a.id]}
              strokeDasharray={`${len * drawn} ${c}`}
              strokeDashoffset={-offset * drawn}
            />
          );
          offset += (Math.max(a.pct, 0) / 100) * c;
          return arc;
        })}
      </svg>
      <div className="ring-label" aria-hidden="true">
        {children}
      </div>
    </div>
  );
}

function AllocationCard({ allocation, count }: { allocation: Allocation[]; count: number }) {
  if (!allocation.length) return null;
  return (
    <section className="card">
      <h2>What you own</h2>
      <div className="alloc">
        <Donut allocation={allocation}>
          <div>
            <b>{count}</b>
            <span>{count === 1 ? 'holding' : 'holdings'}</span>
          </div>
        </Donut>
        <ul className="list legend">
          {allocation.map((a) => (
            <li key={a.id}>
              <span className="dot" style={{ background: CLASS_COLORS[a.id] }} aria-hidden="true" />
              <span className="legend-label">{a.label}</span>
              <span className="muted small">{fmt0(a.value)}</span>
              <strong>{Math.round(a.pct)}%</strong>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function TickerBubble({ holding }: { holding: Holding }) {
  const text =
    holding.asset_class === 'cash'
      ? '$'
      : (holding.ticker || holding.name || '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 4);
  return (
    <span
      className="ticker"
      style={{ '--tint': CLASS_COLORS[holding.asset_class] } as CSSProperties}
      aria-hidden="true"
    >
      <span className={text.length > 3 ? 'tiny' : ''}>{text}</span>
    </span>
  );
}

function HoldingsCard({
  holdings,
  onSelect,
}: {
  holdings: Holding[];
  total?: number;
  onSelect: (holding: Holding) => void;
}) {
  const [sort, setSort] = useState('value');
  if (!holdings.length) return null;
  const sorted =
    sort === 'value' ? holdings : [...holdings].sort((a, b) => (b.gain_pct ?? -Infinity) - (a.gain_pct ?? -Infinity));
  return (
    <section className="card">
      <div className="row-head">
        <h2>Holdings</h2>
        <div className="segmented" role="group" aria-label="Sort holdings">
          <button
            className={sort === 'value' ? 'on' : ''}
            onClick={() => setSort('value')}
            aria-pressed={sort === 'value'}
          >
            Value
          </button>
          <button
            className={sort === 'gain' ? 'on' : ''}
            onClick={() => setSort('gain')}
            aria-pressed={sort === 'gain'}
          >
            Gain
          </button>
        </div>
      </div>
      <ul className="list">
        {sorted.map((h) => (
          <li key={`${h.account_id}-${h.security_id}`}>
            <button className="holding as-button" onClick={() => onSelect(h)}>
              <TickerBubble holding={h} />
              <div className="holding-text">
                <span>{h.asset_class === 'cash' ? 'Uninvested cash' : h.ticker || h.name}</span>
                <span className="muted small">
                  {h.asset_class === 'cash' ? h.account_name : `${shares(h.quantity)} sh · ${fmt(h.price)}`}
                </span>
                <span className="weight" aria-hidden="true">
                  <span
                    style={{
                      width: `${Math.min(100, Math.max(h.weight_pct, 0))}%`,
                      background: CLASS_COLORS[h.asset_class],
                    }}
                  />
                </span>
              </div>
              <div className="holding-amt">
                <strong>{fmt(h.value)}</strong>
                {h.gain != null && (
                  <span className={h.gain >= 0 ? 'gain pos' : 'gain neg'}>{signedPct(h.gain_pct)}</span>
                )}
              </div>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HoldingSheet({ holding: h, onClose }: { holding: Holding; onClose: () => void }) {
  const cash = h.asset_class === 'cash';
  return (
    <Sheet title={cash ? 'Uninvested cash' : h.ticker || h.name || ''} onClose={onClose}>
      {!cash && h.ticker && h.name && <p className="muted">{h.name}</p>}
      <dl className="facts">
        <div>
          <dt>Value</dt>
          <dd>{fmt(h.value)}</dd>
        </div>
        {!cash && (
          <div>
            <dt>Shares</dt>
            <dd>{shares(h.quantity)}</dd>
          </div>
        )}
        {!cash && (
          <div>
            <dt>Price</dt>
            <dd>{fmt(h.price)}</dd>
          </div>
        )}
        {h.avg_cost != null && (
          <div>
            <dt>Average cost</dt>
            <dd>{fmt(h.avg_cost)}</dd>
          </div>
        )}
        {h.cost_basis != null && !cash && (
          <div>
            <dt>You paid</dt>
            <dd>{fmt(h.cost_basis)}</dd>
          </div>
        )}
        {h.gain != null && (
          <div>
            <dt>Gain</dt>
            <dd className={h.gain >= 0 ? 'pos' : 'neg'}>
              {signedMoney(h.gain)} ({signedPct(h.gain_pct)})
            </dd>
          </div>
        )}
        <div>
          <dt>Share of portfolio</dt>
          <dd>{h.weight_pct.toFixed(1)}%</dd>
        </div>
        <div>
          <dt>Account</dt>
          <dd>{h.account_name}</dd>
        </div>
      </dl>
      {!cash && h.gain == null && (
        <p className="muted small">
          Your brokerage didn’t share what you paid for this one, so there’s no gain to show.
        </p>
      )}
    </Sheet>
  );
}

const ACTIVITY_LABEL: Record<string, string> = {
  dividend: 'Dividend',
  'qualified dividend': 'Dividend',
  'non-qualified dividend': 'Dividend',
  interest: 'Interest',
  deposit: 'Deposit',
  contribution: 'Deposit',
  withdrawal: 'Withdrawal',
  distribution: 'Withdrawal',
  buy: 'Bought',
  sell: 'Sold',
  fee: 'Fee',
};

function activityText(t: InvestmentActivity) {
  const label = ACTIVITY_LABEL[t.subtype ?? ''] ?? ACTIVITY_LABEL[t.type] ?? t.name;
  if ((t.type === 'buy' || t.type === 'sell') && t.ticker)
    return `${label} ${shares(Math.abs(t.quantity ?? 0))} ${t.ticker}`;
  if (label === 'Dividend' && t.ticker) return `${t.ticker} dividend`;
  return label;
}

function IncomeCard({
  income,
  activity,
}: {
  income: { dividends_ytd: number; dividends_12m: number; deposits_12m: number; withdrawals_12m: number };
  activity: InvestmentActivity[];
}) {
  const [all, setAll] = useState(false);
  const shown = all ? activity : activity.slice(0, 6);
  if (!activity.length && !income.dividends_12m && !income.deposits_12m) return null;
  return (
    <section className="card">
      <h2>Dividends and deposits</h2>
      <p className="muted small">Dividends this year and over the last 12 months, and what you put in.</p>
      <div className="stats three">
        <div>
          <span className="label">This year</span>
          <strong className="pos">{fmt(income.dividends_ytd)}</strong>
        </div>
        <div>
          <span className="label">Last 12 mo</span>
          <strong className="pos">{fmt(income.dividends_12m)}</strong>
        </div>
        <div>
          <span className="label">You added</span>
          <strong>{fmt0(income.deposits_12m - income.withdrawals_12m)}</strong>
        </div>
      </div>
      {activity.length > 0 && (
        <>
          <h3 className="sub">Recent activity</h3>
          <ul className="list">
            {shown.map((t) => {
              const cashIn = -t.amount; // Plaid: negative amount = cash into the account
              const isIncome = ['Dividend', 'Interest', 'Deposit'].includes(ACTIVITY_LABEL[t.subtype ?? '']);
              return (
                <li key={t.id} className="acct activity-row">
                  <div>
                    <span>{activityText(t)}</span>
                    <span className="muted small">
                      {shortDate(t.date)} · {t.account_name}
                    </span>
                  </div>
                  <strong className={isIncome && cashIn > 0 ? 'amount pos' : ''}>{signedMoney(cashIn)}</strong>
                </li>
              );
            })}
          </ul>
          {activity.length > 6 && (
            <button className="link" onClick={() => setAll(!all)}>
              {all ? 'Show less' : `Show all ${activity.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function AccountsCard({
  accounts,
}: {
  accounts: { account_id: string; name: string; institution: string | null; value: number; gain: number | null }[];
}) {
  return (
    <section className="card">
      <h2>By account</h2>
      <ul className="list tight">
        {accounts.map((a) => (
          <li key={a.account_id} className="acct">
            <div>
              <span>{a.name}</span>
              <span className="muted small">{a.institution}</span>
            </div>
            <div className="holding-amt">
              <strong>{fmt(a.value)}</strong>
              {a.gain != null && (
                <span className={a.gain >= 0 ? 'gain pos' : 'gain neg'}>{signedMoney(a.gain, fmt0)}</span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
