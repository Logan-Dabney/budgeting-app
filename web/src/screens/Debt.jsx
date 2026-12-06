import { useEffect, useState } from 'react';
import { api } from '../api/client.ts';
import { ErrorNote, Empty, Sheet, LineChart, Bar } from '../components.jsx';
import MortgagePayoffs from './MortgagePayoff.jsx';
import { monthLabel } from '../utils/dates.ts';
import { fmt, fmt0 } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';

const short = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};
const duration = (months) => {
  if (months == null) return 'never';
  const y = Math.floor(months / 12),
    m = months % 12;
  return [y && `${y} yr`, m && `${m} mo`].filter(Boolean).join(' ') || 'this month';
};

const STRATEGY_TEXT = {
  avalanche: 'Highest interest rate first. Pays the least interest overall.',
  snowball: 'Smallest balance first. Knocks out whole debts sooner, which keeps you going.',
};

const dayLabel = (date) => {
  if (!date) return null;
  const [y, m, dd] = date.split('-').map(Number);
  return new Date(y, m - 1, dd).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

// Your home's value next to what you owe on it. The value comes from a
// monthly RentCast estimate, or from what you typed in.
export function HomeEquity({ data, reload, navigate }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!data?.homes.length) return null;
  const refresh = async (id) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/homes/${encodeURIComponent(id)}/refresh`, { method: 'POST' });
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return data.homes.map((h) => (
    <section key={h.account_id} className="card">
      <div className="row-head">
        <h2>🏡 {h.name}</h2>
        <span className="tag">{h.source === 'rentcast' ? 'Auto estimate' : 'Your value'}</span>
      </div>
      <div className="stats equity">
        <div>
          <span className="label">Worth</span>
          <strong>{fmt0(h.value)}</strong>
        </div>
        <div>
          <span className="label">Owed</span>
          <strong>{fmt0(h.owed)}</strong>
        </div>
        <div>
          <span className="label">Equity</span>
          <strong className={h.equity < 0 ? 'neg' : 'pos'}>{fmt0(h.equity)}</strong>
        </div>
      </div>
      {h.equity_percent != null && h.owed > 0 && (
        <>
          <p className="muted small">You own {Math.max(0, h.equity_percent)}% of your home</p>
          <Bar value={Math.max(0, h.equity_percent)} max={100} />
        </>
      )}
      <dl className="facts" style={{ marginTop: 12 }}>
        {h.range && (
          <div>
            <dt>Likely range</dt>
            <dd>
              {fmt0(h.range.low)} to {fmt0(h.range.high)}
            </dd>
          </div>
        )}
        {h.estimated_at && (
          <div>
            <dt>Estimated</dt>
            <dd>{dayLabel(h.estimated_at)}</dd>
          </div>
        )}
        {h.next_estimate && (
          <div>
            <dt>Next estimate</dt>
            <dd>{dayLabel(h.next_estimate)}</dd>
          </div>
        )}
      </dl>
      {h.rentcast_facts && h.source === 'rentcast' && (
        <p className="muted small">
          Based on{' '}
          {[
            h.rentcast_facts.bedrooms != null && `${h.rentcast_facts.bedrooms} bd`,
            h.rentcast_facts.bathrooms != null && `${h.rentcast_facts.bathrooms} ba`,
            h.rentcast_facts.square_footage != null && `${h.rentcast_facts.square_footage.toLocaleString()} sq ft`,
            h.rentcast_facts.year_built && `built ${h.rentcast_facts.year_built}`,
            h.rentcast_facts.last_sale_price &&
              `last sold ${fmt0(h.rentcast_facts.last_sale_price)}${h.rentcast_facts.last_sale_date ? ` in ${h.rentcast_facts.last_sale_date.slice(0, 4)}` : ''}`,
          ]
            .filter(Boolean)
            .join(' · ')}
          {h.comparables ? `, compared with ${h.comparables} nearby homes` : ''}. If that's off, add your home's details
          under Accounts.
        </p>
      )}
      {h.last_error && <p className="note error">The last estimate failed: {h.last_error}</p>}
      <ErrorNote error={error} />
      {h.auto_update && data.auto_available ? (
        <>
          <button className="link" onClick={() => refresh(h.account_id)} disabled={busy || data.usage?.left === 0}>
            {busy ? 'Checking…' : 'Get a new estimate now'}
          </button>
          {data.usage && (
            <p className="muted small">
              {data.usage.left === 0
                ? `This month's ${data.usage.limit} home value lookups are used up, so the value stays as is until the 1st. Everything else still syncs.`
                : `${data.usage.used} of ${data.usage.limit} home value lookups used this month.`}
            </p>
          )}
        </>
      ) : (
        <p className="muted small">
          {data.auto_available
            ? 'Add the address and turn on automatic updates (Accounts, tap the home) to keep this current.'
            : 'You set this value. Update it from Accounts any time.'}
        </p>
      )}
      {!h.auto_update && (
        <button className="link" onClick={() => navigate('accounts')}>
          Go to Accounts
        </button>
      )}
    </section>
  ));
}

// Your mortgage, kept current for you: from the lender through Plaid, or
// from the payments we spot if you added it yourself.
export function Mortgages({ data, navigate }) {
  if (!data) return null;
  const { mortgages, unassigned_payments: unassigned } = data;
  if (mortgages.length === 0) {
    if (!unassigned?.length) return null;
    const p = unassigned[0];
    return (
      <section className="card">
        <h2>🏠 Mortgage</h2>
        <p className="note">
          We see mortgage payments ({fmt0(p.amount)} to {p.name} on {dayLabel(p.date)}) but no mortgage. Link your
          lender, or add it yourself, and its balance will keep itself up to date.
        </p>
        <button className="secondary" onClick={() => navigate('accounts')}>
          Set up my mortgage
        </button>
      </section>
    );
  }
  return mortgages.map((m) => (
    <section key={m.account_id} className="card">
      <div className="row-head">
        <h2>🏠 {m.name}</h2>
        <span className="tag">
          {m.source === 'plaid' ? 'Auto from lender' : m.source === 'manual' ? 'Auto from payments' : 'Linked'}
        </span>
      </div>
      <div className="stats">
        <div>
          <span className="label">Owed</span>
          <strong>{fmt0(m.balance)}</strong>
        </div>
        <div>
          <span className="label">Rate</span>
          <strong>{m.interest_rate != null ? `${m.interest_rate}%` : '—'}</strong>
        </div>
        <div>
          <span className="label">Payment</span>
          <strong>{m.monthly_payment != null ? fmt0(m.monthly_payment) : '—'}</strong>
        </div>
      </div>
      {m.paid_off_percent != null && (
        <>
          <p className="muted small">
            {m.paid_off_percent}% paid off of {fmt0(m.origination_principal)}
          </p>
          <Bar value={m.paid_off_percent} max={100} />
        </>
      )}
      {m.past_due_amount > 0 && <p className="note error">{fmt(m.past_due_amount)} is past due.</p>}
      <dl className="facts" style={{ marginTop: 12 }}>
        {m.next_payment_due && (
          <div>
            <dt>Next payment due</dt>
            <dd>{dayLabel(m.next_payment_due)}</dd>
          </div>
        )}
        {m.last_payment && (
          <div>
            <dt>Last payment</dt>
            <dd>
              {fmt(m.last_payment.amount)} · {dayLabel(m.last_payment.date)}
            </dd>
          </div>
        )}
        {m.principal_and_interest != null && (
          <div>
            <dt>Principal and interest</dt>
            <dd>{fmt(m.principal_and_interest)}/mo</dd>
          </div>
        )}
        {m.escrow_monthly != null && (
          <div>
            <dt>Escrow</dt>
            <dd>{fmt(m.escrow_monthly)}/mo</dd>
          </div>
        )}
        {m.escrow_balance != null && (
          <div>
            <dt>Escrow balance</dt>
            <dd>{fmt(m.escrow_balance)}</dd>
          </div>
        )}
        {m.ytd_interest_paid != null && (
          <div>
            <dt>Interest paid this year</dt>
            <dd>{fmt0(m.ytd_interest_paid)}</dd>
          </div>
        )}
        {m.rate_type && (
          <div>
            <dt>Rate type</dt>
            <dd>{m.rate_type === 'fixed' ? 'Fixed' : 'Variable'}</dd>
          </div>
        )}
        {m.maturity_date && (
          <div>
            <dt>Paid off on schedule</dt>
            <dd>{dayLabel(m.maturity_date)}</dd>
          </div>
        )}
      </dl>
      {m.source === 'plaid' && (
        <p className="muted small">Updates from {m.institution || 'your lender'} every sync. Nothing to type in.</p>
      )}
      {m.source === 'manual' && (
        <p className="muted small">
          {m.needs_rate
            ? 'Add the interest rate (Accounts, tap the mortgage) so each payment can bring the balance down.'
            : `You set the balance on ${dayLabel(m.balance_as_of)}. ${m.payments_since ? `${m.payments_since} payment${m.payments_since === 1 ? '' : 's'} since have` : 'Each mortgage payment from your bank will have'} its principal taken off. Correct it any time from Accounts.`}
        </p>
      )}
    </section>
  ));
}

export default function Debt({ navigate }) {
  const settings = useApi(() => api('/settings'), []);
  const mortgages = useApi(() => api('/mortgages'), []);
  const homes = useApi(() => api('/homes'), []);
  const [strategy, setStrategy] = useState(null);
  const [extra, setExtra] = useState('');
  const [query, setQuery] = useState(null);
  const plan = useApi(
    () => (query ? api(`/debt-plan?${new URLSearchParams(query)}`) : Promise.resolve(null)),
    [query && JSON.stringify(query)],
  );
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!settings.data || strategy) return;
    setStrategy(settings.data.debtStrategy);
    setExtra(String(settings.data.debtExtra || ''));
    setQuery({ strategy: settings.data.debtStrategy, extra: settings.data.debtExtra || 0 });
  }, [settings.data, strategy]);

  // Save choices so month end and the next visit use them.
  const save = async (changes) => {
    setError(null);
    const next = { strategy, extra: Number(extra) || 0, ...changes };
    setQuery(next);
    try {
      await api('/settings', { method: 'PUT', body: { debtStrategy: next.strategy, debtExtra: next.extra } });
    } catch (err) {
      setError(err);
    }
  };

  const d = plan.data;
  if (settings.error || plan.error) return <ErrorNote error={settings.error || plan.error} onRetry={plan.reload} />;
  if (!d) return null;
  if (d.debts.length === 0) {
    return (
      <>
        <section className="card">
          <h2>Debt payoff</h2>
          <Empty>No cards or loans with a balance. If you have a loan that isn't linked, add it under Accounts.</Empty>
          <button className="secondary" onClick={() => navigate('accounts')}>
            Go to Accounts
          </button>
        </section>
        <HomeEquity data={homes.data} reload={homes.reload} navigate={navigate} />
        <Mortgages data={mortgages.data} navigate={navigate} />
        <MortgagePayoffs navigate={navigate} />
      </>
    );
  }

  const p = d.plans[d.strategy];
  const other = d.plans[d.strategy === 'avalanche' ? 'snowball' : 'avalanche'];
  const points = p.schedule.map((s) => ({ y: s.balance, label: short(s.month) }));
  const cmp = d.compared_to_minimums;

  return (
    <>
      <section className="card hero">
        <span className="label">Debt-free</span>
        <strong>{p.debt_free_month ? monthLabel(p.debt_free_month) : 'Not at this pace'}</strong>
        <span className="muted">
          {fmt0(d.total)} owed · {fmt0(p.monthly_payment)}/mo · {fmt0(p.total_interest)} interest
        </span>
        {p.never && <p className="note error">These payments don't cover the interest. Add extra per month below.</p>}
        {cmp?.months_sooner > 0 && (
          <p className="note">
            {duration(cmp.months_sooner)} sooner and {fmt0(cmp.interest_saved)} less interest than paying only the
            minimums.
          </p>
        )}
        {cmp?.minimums_never_finish && <p className="note">Paying only the minimums would never clear this debt.</p>}
      </section>

      <HomeEquity data={homes.data} reload={homes.reload} navigate={navigate} />
      <Mortgages data={mortgages.data} navigate={navigate} />
      <MortgagePayoffs navigate={navigate} />

      <section className="card">
        <h2>Your plan</h2>
        <div className="segmented wide" role="group" aria-label="Strategy">
          {['avalanche', 'snowball'].map((s) => (
            <button
              key={s}
              className={d.strategy === s ? 'on' : ''}
              aria-pressed={d.strategy === s}
              onClick={() => {
                setStrategy(s);
                save({ strategy: s });
              }}
            >
              {s === 'avalanche' ? 'Avalanche' : 'Snowball'}
            </button>
          ))}
        </div>
        <p className="muted small">{STRATEGY_TEXT[d.strategy]}</p>
        {other.months !== null && p.months !== null && other.total_interest !== p.total_interest && (
          <p className="muted small">
            {d.strategy === 'avalanche' ? 'Snowball' : 'Avalanche'} would take {duration(other.months)} and cost{' '}
            {fmt0(other.total_interest)} in interest (
            {other.total_interest > p.total_interest
              ? `${fmt0(other.total_interest - p.total_interest)} more`
              : `${fmt0(p.total_interest - other.total_interest)} less`}
            ).
          </p>
        )}
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            save({});
          }}
        >
          <label htmlFor="debt-extra">Extra each month, on top of minimums</label>
          <div className="inline-input">
            <div className="money-input">
              <span>$</span>
              <input
                id="debt-extra"
                inputMode="numeric"
                value={extra}
                onChange={(e) => setExtra(e.target.value.replace(/[^0-9.]/g, ''))}
                placeholder="0"
              />
            </div>
            <button className="secondary">Update</button>
          </div>
        </form>
        <ErrorNote error={error} />
        {points.length > 1 && <LineChart points={points} format={fmt0} label="Total debt over time" height={110} />}
      </section>

      <section className="card">
        <h2>Payoff order</h2>
        <ol className="list payoff">
          {p.order.map((o, i) => {
            const debt = d.debts.find((x) => x.account_id === o.account_id);
            return (
              <li key={o.account_id}>
                <button className="cat-row" onClick={() => setEditing(debt)}>
                  <div className="cat-line">
                    <span>
                      <span className="step">{i + 1}</span>
                      {debt.name}
                    </span>
                    <span>{fmt0(debt.balance)}</span>
                  </div>
                  <div className="cat-sub muted">
                    {debt.interest_rate != null ? `${debt.interest_rate}% APR` : 'APR not set'}
                    {' · '}
                    {fmt0(debt.plan_minimum)}/mo {debt.excludes_escrow ? 'principal and interest' : 'minimum'}
                    {debt.min_payment_estimated ? ' (estimated)' : ''}
                    {' · '}
                    {o.paid_off_month ? `paid off ${short(o.paid_off_month)}` : 'not paid off'}
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
        {d.missing_rates.length > 0 && (
          <p className="note warn">
            Add the interest rate for {d.missing_rates.join(', ')} (tap it) so the plan is accurate. It's on your
            statement.
          </p>
        )}
        <p className="muted small">Month end suggests putting part of your leftover toward the first debt here.</p>
      </section>

      {editing && (
        <DebtTermsSheet
          debt={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            plan.reload();
          }}
        />
      )}
    </>
  );
}

export function DebtTermsSheet({ debt, onClose, onSaved }) {
  const [rate, setRate] = useState(debt.interest_rate ?? '');
  const [min, setMin] = useState(debt.min_payment ?? '');
  const [error, setError] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    try {
      await api(`/accounts/${encodeURIComponent(debt.account_id)}/debt`, {
        method: 'PUT',
        body: { interest_rate: rate, min_payment: min },
      });
      onSaved();
    } catch (err) {
      setError(err);
    }
  };
  const fromLender = debt.from_lender ?? debt.terms_source === 'plaid';
  if (fromLender) {
    return (
      <Sheet title={debt.name} onClose={onClose}>
        <dl className="facts">
          <div>
            <dt>Balance</dt>
            <dd>{fmt(debt.balance ?? debt.balance_current)}</dd>
          </div>
          <div>
            <dt>Interest rate</dt>
            <dd>{debt.interest_rate != null ? `${debt.interest_rate}%` : '—'}</dd>
          </div>
          <div>
            <dt>{debt.subtype === 'mortgage' ? 'Monthly payment' : 'Minimum payment'}</dt>
            <dd>{debt.min_payment != null ? fmt(debt.min_payment) : '—'}</dd>
          </div>
          {debt.next_payment_due && (
            <div>
              <dt>Next due</dt>
              <dd>{dayLabel(debt.next_payment_due)}</dd>
            </div>
          )}
        </dl>
        <p className="muted small">
          These come straight from your lender and update every sync, so there's nothing to enter.
        </p>
        <button className="secondary" onClick={onClose}>
          Done
        </button>
      </Sheet>
    );
  }
  return (
    <Sheet title={debt.name} onClose={onClose}>
      <dl className="facts">
        <div>
          <dt>Balance</dt>
          <dd>{fmt(debt.balance ?? debt.balance_current)}</dd>
        </div>
      </dl>
      <form className="form" onSubmit={save}>
        <label htmlFor="dt-rate">Interest rate (APR %)</label>
        <input
          id="dt-rate"
          inputMode="decimal"
          value={rate}
          onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))}
          placeholder="e.g. 24.99"
        />
        <label htmlFor="dt-min">Minimum payment</label>
        <div className="money-input">
          <span>$</span>
          <input
            id="dt-min"
            inputMode="decimal"
            value={min}
            onChange={(e) => setMin(e.target.value.replace(/[^0-9.]/g, ''))}
            placeholder="Leave empty to estimate"
          />
        </div>
        <ErrorNote error={error} />
        <button className="primary">Save</button>
      </form>
    </Sheet>
  );
}
