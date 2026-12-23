import { useState } from 'react';
import type { MonthOwed } from '../../../shared/types/owed.ts';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { UncategorizedNote } from '../components/UncategorizedNote.tsx';
import { MonthPicker } from '../components/MonthPicker.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { OwedMonthNote } from '../components/OwedMonthNote.tsx';
import { Empty } from '../components/Empty.tsx';
import { Bar } from '../components/Bar.tsx';
import { CategoryIcon } from '../components/CategoryIcon.tsx';
import { AlertIcon, type AlertIconShape } from '../components/AlertIcon.tsx';
import { thisMonth, shiftMonth, monthLabel, shortDate } from '../utils/dates.ts';
import { fmt, fmt0, plural, signedMoney } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';

const tone = (n: number) => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
const NOTE_ICON: Record<string, AlertIconShape> = { over: 'warning', up: 'up', down: 'down', price: 'dollar' };
// Its bubble's colour: spending more is red and less is green, as on Trends.
const NOTE_TONE: Record<string, string> = { over: 'budget', up: 'price', down: 'digest', price: 'price' };
const TYPE_LABEL: Record<string, string> = {
  raise_budget: 'Raise',
  goal: 'Goal',
  debt: 'Debt',
  invest: 'Invest',
  savings: 'Save',
  fund: 'Fund',
};

// A category's line in GET /api/reports/:month.
type ReportCategory = {
  id: number;
  name: string;
  spent: number;
  budget: number;
  remaining: number;
  over: boolean;
  prev_spent: number;
};

// A look back at one finished month. The 1st-of-the-month notification opens this.
export default function Report({ params, navigate }: { params: URLSearchParams; navigate: Navigate }) {
  const last = shiftMonth(thisMonth(), -1);
  const asked = params?.get('month') ?? '';
  const [month, setMonth] = useState(/^\d{4}-\d{2}$/.test(asked) && asked <= last ? asked : last);
  const { data: r, error, reload } = useApi(() => api(`/reports/${month}`), [month]);

  const pick = (m: string) => {
    setMonth(m);
    navigate('report', { month: m });
  };

  return (
    <>
      <Header title="Monthly report" back={{ href: `#/month-end?month=${month}`, label: 'Month end' }} />
      <MonthPicker month={month} onChange={pick} max={last} />
      <ErrorNote error={error} onRetry={reload} />
      {!r && !error && <LoadingRows label="Loading the report" rows={5} />}
      {r && !r.has_data && <Empty>Nothing was recorded in {monthLabel(month)}.</Empty>}
      {r && r.has_data && (
        <>
          <section className="card hero">
            <span className="label">
              {r.totals.leftover >= 0 ? `Left over in ${r.label}` : `Overspent in ${r.label}`}
            </span>
            <strong>{fmt0(Math.abs(r.totals.leftover))}</strong>
            <span className="muted">
              {fmt0(r.totals.income)} in, {fmt0(r.totals.spent)} spent
              {r.totals.saved_pct != null && r.totals.leftover > 0 && ` · ${r.totals.saved_pct}% saved`}
            </span>
            <div className="hero-pills">
              {r.net_worth && (
                <span className="hero-pill">
                  Net worth<b>{signedMoney(r.net_worth.change, fmt0)}</b>
                </span>
              )}
              {r.previous.spent > 0 && (
                <span className="hero-pill">
                  Spending vs {r.previous.label.slice(0, 3)}
                  <b>{signedMoney(r.previous.spent_change, fmt0)}</b>
                </span>
              )}
            </div>
          </section>

          <UncategorizedNote
            amount={r.totals.uncategorized_in}
            month={month}
            categories={r.categories}
            navigate={navigate}
          />

          {r.notable.length > 0 && (
            <section className="card">
              <h2>What stood out</h2>
              <ul className="list tight roomy report-notes">
                {r.notable.map((n: { kind: string; category_id?: number; text: string }, i: number) => (
                  <li key={i}>
                    <span className={`alert-icon ${NOTE_TONE[n.kind] ?? 'digest'}`} aria-hidden="true">
                      <AlertIcon shape={NOTE_ICON[n.kind] ?? 'dot'} />
                    </span>
                    {n.category_id ? (
                      <button
                        className="as-link"
                        onClick={() => navigate('activity', { category_id: n.category_id ?? '', month })}
                      >
                        {n.text}
                      </button>
                    ) : (
                      <span>{n.text}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="card">
            <div className="row-head">
              <h2>Spending</h2>
              <span className="muted">
                {fmt0(r.totals.spent)}
                {r.totals.budgeted > 0 && ` of ${fmt0(r.totals.budgeted)}`}
              </span>
            </div>
            <div className="stats three">
              <div>
                <span className="label">Bills</span>
                <strong>{fmt0(r.totals.bills)}</strong>
              </div>
              <div>
                <span className="label">Everyday</span>
                <strong>{fmt0(r.totals.everyday)}</strong>
              </div>
              <div>
                <span className="label">{r.previous.label.slice(0, 3)}</span>
                <strong>{fmt0(r.previous.spent)}</strong>
              </div>
            </div>
            <ul className="list">
              {r.categories.map((c: ReportCategory) => (
                <li key={c.id}>
                  <button
                    className="cat-row cat-head"
                    onClick={() => navigate('activity', { category_id: c.id, month })}
                  >
                    <CategoryIcon name={c.name} />
                    <div className="cat-body">
                      <div className="cat-line">
                        <span>{c.name}</span>
                        <span className={c.over ? 'neg' : 'muted'}>
                          {c.budget > 0
                            ? c.over
                              ? `${fmt0(c.spent - c.budget)} over`
                              : `${fmt0(c.remaining)} under`
                            : fmt0(c.spent)}
                        </span>
                      </div>
                      <Bar value={c.spent} max={c.budget} over={c.over} />
                      <div className="cat-sub muted">
                        {fmt(c.spent)}
                        {c.budget > 0 ? ` of ${fmt0(c.budget)}` : ''}
                        {c.prev_spent > 0 && ` · ${fmt0(c.prev_spent)} in ${r.previous.label.slice(0, 3)}`}
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {(r.biggest.length > 0 || r.top_merchants.length > 0) && (
            <section className="card">
              <h2>Where it went</h2>
              {r.top_merchants.length > 0 && (
                <>
                  <h3 className="sub">Top places</h3>
                  <ul className="list tight roomy">
                    {r.top_merchants.map((m: { name: string; amount: number; count: number }) => (
                      <li key={m.name} className="acct">
                        <div>
                          <span>{m.name}</span>
                          <span className="muted small">{plural(m.count, 'charge')}</span>
                        </div>
                        <strong>{fmt0(m.amount)}</strong>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {r.biggest.length > 0 && (
                <>
                  <h3 className="sub">Biggest purchases (not bills)</h3>
                  <ul className="list tight roomy">
                    {r.biggest.map((t: { name: string; amount: number; date: string; category: string }) => (
                      <li key={`${t.name}-${t.date}-${t.amount}`} className="acct">
                        <div>
                          <span>{t.name}</span>
                          <span className="muted small">
                            {t.category} · {shortDate(t.date)}
                          </span>
                        </div>
                        <strong>{fmt(t.amount)}</strong>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}

          {r.income.length > 0 && (
            <section className="card">
              <div className="row-head">
                <h2>Income</h2>
                <strong className="pos">{fmt0(r.totals.income)}</strong>
              </div>
              <ul className="list tight roomy">
                {r.income.map((c: { id: number; name: string; amount: number }) => (
                  <li key={c.id} className="acct">
                    <span>{c.name}</span>
                    <strong>{fmt0(c.amount)}</strong>
                  </li>
                ))}
              </ul>
              {r.previous.income > 0 && Math.abs(r.totals.income - r.previous.income) >= 1 && (
                <p className="muted small">
                  {signedMoney(r.totals.income - r.previous.income, fmt0)} compared with {r.previous.label}.
                </p>
              )}
            </section>
          )}

          <NetWorthCard r={r} navigate={navigate} />

          <LeftoverCard r={r} month={month} navigate={navigate} />
        </>
      )}
    </>
  );
}

// The parts of GET /api/reports/:month the cards below show.
interface ReportParts {
  totals: { leftover: number };
  net_worth: {
    start: { date: string; net_worth: number };
    end: { date: string; net_worth: number };
    change: number;
    cash_change: number;
    investments_change: number;
    debt_paid_down: number;
  } | null;
  investments: {
    end: number | null;
    deposits: number;
    withdrawals: number;
    dividends: number;
    market_change: number | null;
  } | null;
  home: { value: number; equity: number } | null;
  leftover: {
    amount: number;
    suggestions: { type: string; target_id: number | null; label: string; amount: number; reason: string }[];
    applied: { id: number; label: string; amount: number }[];
    shortfall: { message: string } | null;
    owed: MonthOwed;
  };
}

function NetWorthCard({ r, navigate }: { r: ReportParts; navigate: Navigate }) {
  const nw = r.net_worth;
  const inv = r.investments;
  if (!nw && !inv && !r.home) return null;
  return (
    <section className="card">
      <div className="row-head">
        <h2>Net worth</h2>
        {nw && <strong className={tone(nw.change)}>{signedMoney(nw.change, fmt0)}</strong>}
      </div>
      {nw ? (
        <>
          <p className="muted small">
            {fmt0(nw.start.net_worth)} on {shortDate(nw.start.date)} → {fmt0(nw.end.net_worth)} on{' '}
            {shortDate(nw.end.date)}
          </p>
          <div className="stats three">
            <div>
              <span className="label">Cash</span>
              <strong className={tone(nw.cash_change)}>{signedMoney(nw.cash_change, fmt0)}</strong>
            </div>
            <div>
              <span className="label">Investments</span>
              <strong className={tone(nw.investments_change)}>{signedMoney(nw.investments_change, fmt0)}</strong>
            </div>
            <div>
              <span className="label">Debt paid</span>
              <strong className={tone(nw.debt_paid_down)}>{signedMoney(nw.debt_paid_down, fmt0)}</strong>
            </div>
          </div>
        </>
      ) : (
        <p className="muted small">
          Net worth is recorded daily, so the change shows from the first full month the app was running.
        </p>
      )}

      {inv && (
        <>
          <h3 className="sub">Investments</h3>
          <ul className="list tight roomy">
            {inv.end != null && (
              <li className="acct">
                <span>Value at month end</span>
                <strong>{fmt0(inv.end)}</strong>
              </li>
            )}
            {inv.deposits - inv.withdrawals !== 0 && (
              <li className="acct">
                <span>You put in</span>
                <strong>{signedMoney(inv.deposits - inv.withdrawals, fmt0)}</strong>
              </li>
            )}
            {inv.dividends > 0 && (
              <li className="acct">
                <span>Dividends and interest</span>
                <strong className="pos">{fmt(inv.dividends)}</strong>
              </li>
            )}
            {inv.market_change != null && (
              <li className="acct">
                <span>Market gain or loss</span>
                <strong className={tone(inv.market_change)}>{signedMoney(inv.market_change, fmt0)}</strong>
              </li>
            )}
          </ul>
          <button className="as-link small" onClick={() => navigate('insights', { view: 'invest' })}>
            See your holdings
          </button>
        </>
      )}

      {r.home && (
        <>
          <h3 className="sub">Home</h3>
          <ul className="list tight roomy">
            <li className="acct">
              <span>Home value (latest)</span>
              <strong>{fmt0(r.home.value)}</strong>
            </li>
            <li className="acct">
              <span>Your equity</span>
              <strong>{fmt0(r.home.equity)}</strong>
            </li>
          </ul>
          <button className="as-link small" onClick={() => navigate('insights', { view: 'debt' })}>
            See home and mortgage
          </button>
        </>
      )}
    </section>
  );
}

function LeftoverCard({ r, month, navigate }: { r: ReportParts; month: string; navigate: Navigate }) {
  const { amount, suggestions, applied, shortfall, owed } = r.leftover;
  // Less than what was left over when rollover categories keep some of it, or others still owe it.
  const what = amount < r.totals.leftover ? 'left to plan' : 'leftover';
  const open = () => navigate('month-end', { month });
  return (
    <section className="card">
      <h2>{shortfall ? 'No leftover' : `Your ${fmt0(Math.floor(amount))} ${what}`}</h2>
      {shortfall && <p>{shortfall.message}</p>}
      <OwedMonthNote owed={owed} explained={Boolean(shortfall)} />
      {applied.length > 0 ? (
        <>
          <p className="muted small">You already decided where it goes:</p>
          <ul className="list tight roomy">
            {applied.map((a) => (
              <li key={a.id} className="acct">
                <span>{a.label}</span>
                <strong>{fmt0(a.amount)}</strong>
              </li>
            ))}
          </ul>
        </>
      ) : (
        suggestions.length > 0 && (
          <>
            <p className="muted small">Here's where it could go:</p>
            <ul className="list tight roomy">
              {suggestions.map((s, i) => (
                <li key={`${s.type}-${s.target_id}-${i}`} className="acct">
                  <div>
                    <span>
                      <span className="tag">{TYPE_LABEL[s.type]}</span> {s.label}
                    </span>
                    <span className="muted small">{s.reason}</span>
                  </div>
                  <strong>{fmt0(s.amount)}</strong>
                </li>
              ))}
            </ul>
            <button className="primary" onClick={open}>
              Review and use this plan
            </button>
          </>
        )
      )}
    </section>
  );
}
