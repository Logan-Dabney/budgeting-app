import { useEffect, useState } from 'react';
import { api, fmt, fmt0, monthLabel } from '../api.js';
import { useApi, ErrorNote, Empty, Sheet, LineChart } from '../components.jsx';

const short = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};
const duration = (months) => {
  if (months == null) return 'never';
  const y = Math.floor(months / 12), m = months % 12;
  return [y && `${y} yr`, m && `${m} mo`].filter(Boolean).join(' ') || 'this month';
};

const STRATEGY_TEXT = {
  avalanche: 'Highest interest rate first. Pays the least interest overall.',
  snowball: 'Smallest balance first. Knocks out whole debts sooner, which keeps you going.',
};

export default function Debt({ navigate }) {
  const settings = useApi(() => api('/settings'), []);
  const [strategy, setStrategy] = useState(null);
  const [extra, setExtra] = useState('');
  const [query, setQuery] = useState(null);
  const plan = useApi(() => (query ? api(`/debt-plan?${new URLSearchParams(query)}`) : Promise.resolve(null)), [query && JSON.stringify(query)]);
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
    try { await api('/settings', { method: 'PUT', body: { debtStrategy: next.strategy, debtExtra: next.extra } }); }
    catch (err) { setError(err); }
  };

  const d = plan.data;
  if (settings.error || plan.error) return <ErrorNote error={settings.error || plan.error} onRetry={plan.reload} />;
  if (!d) return null;
  if (d.debts.length === 0) {
    return (
      <section className="card">
        <h2>Debt payoff</h2>
        <Empty>No cards or loans with a balance. If you have a loan that isn't linked, add it under Accounts.</Empty>
        <button className="secondary" onClick={() => navigate('accounts')}>Go to Accounts</button>
      </section>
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
          <p className="note">{duration(cmp.months_sooner)} sooner and {fmt0(cmp.interest_saved)} less interest than paying only the minimums.</p>
        )}
        {cmp?.minimums_never_finish && <p className="note">Paying only the minimums would never clear this debt.</p>}
      </section>

      <section className="card">
        <h2>Your plan</h2>
        <div className="segmented wide" role="group" aria-label="Strategy">
          {['avalanche', 'snowball'].map((s) => (
            <button key={s} className={d.strategy === s ? 'on' : ''} aria-pressed={d.strategy === s}
              onClick={() => { setStrategy(s); save({ strategy: s }); }}>
              {s === 'avalanche' ? 'Avalanche' : 'Snowball'}
            </button>
          ))}
        </div>
        <p className="muted small">{STRATEGY_TEXT[d.strategy]}</p>
        {other.months !== null && p.months !== null && other.total_interest !== p.total_interest && (
          <p className="muted small">
            {d.strategy === 'avalanche' ? 'Snowball' : 'Avalanche'} would take {duration(other.months)} and cost {fmt0(other.total_interest)} in interest
            ({other.total_interest > p.total_interest ? `${fmt0(other.total_interest - p.total_interest)} more` : `${fmt0(p.total_interest - other.total_interest)} less`}).
          </p>
        )}
        <form className="form" onSubmit={(e) => { e.preventDefault(); save({}); }}>
          <label htmlFor="debt-extra">Extra each month, on top of minimums</label>
          <div className="inline-input">
            <div className="money-input"><span>$</span><input id="debt-extra" inputMode="numeric" value={extra}
              onChange={(e) => setExtra(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0" /></div>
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
                    <span><span className="step">{i + 1}</span>{debt.name}</span>
                    <span>{fmt0(debt.balance)}</span>
                  </div>
                  <div className="cat-sub muted">
                    {debt.interest_rate != null ? `${debt.interest_rate}% APR` : 'APR not set'}
                    {' · '}{fmt0(debt.plan_minimum)}/mo minimum{debt.min_payment_estimated ? ' (estimated)' : ''}
                    {' · '}{o.paid_off_month ? `paid off ${short(o.paid_off_month)}` : 'not paid off'}
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
        {d.missing_rates.length > 0 && (
          <p className="note warn">Add the interest rate for {d.missing_rates.join(', ')} (tap it) so the plan is accurate. It's on your statement.</p>
        )}
        <p className="muted small">Month end suggests putting part of your leftover toward the first debt here.</p>
      </section>

      {editing && (
        <DebtTermsSheet debt={editing} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); plan.reload(); }} />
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
      await api(`/accounts/${encodeURIComponent(debt.account_id)}/debt`, { method: 'PUT', body: { interest_rate: rate, min_payment: min } });
      onSaved();
    } catch (err) { setError(err); }
  };
  return (
    <Sheet title={debt.name} onClose={onClose}>
      <dl className="facts">
        <div><dt>Balance</dt><dd>{fmt(debt.balance ?? debt.balance_current)}</dd></div>
      </dl>
      <form className="form" onSubmit={save}>
        <label htmlFor="dt-rate">Interest rate (APR %)</label>
        <input id="dt-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="e.g. 24.99" />
        <label htmlFor="dt-min">Minimum payment</label>
        <div className="money-input"><span>$</span><input id="dt-min" inputMode="decimal" value={min}
          onChange={(e) => setMin(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Leave empty to estimate" /></div>
        <ErrorNote error={error} />
        <button className="primary">Save</button>
      </form>
    </Sheet>
  );
}
