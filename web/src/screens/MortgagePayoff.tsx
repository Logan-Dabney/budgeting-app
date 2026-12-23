import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { AccountSettingsLink } from '../components/AccountSettingsLink.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LineChart } from '../components/LineChart.tsx';
import { monthLabel, shiftMonth, thisMonth } from '../utils/dates.ts';
import { fmt, fmt0 } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const duration = (months: number) => {
  const y = Math.floor(months / 12),
    m = months % 12;
  return [y && `${y} yr`, m && `${m} mo`].filter(Boolean).join(' ') || 'less than a month';
};
const digits = (v: string) => v.replace(/[^0-9.]/g, '');
const asText = (n: number) => (n ? String(n) : '');

// Extra payments toward a mortgage, as saved.
interface PayoffPlan {
  extra_monthly: number;
  extra_annual: number;
  annual_month: number;
  one_time: { month: string; amount: number }[];
}

// The same, as typed into the form.
interface PayoffForm {
  extra_monthly: string;
  extra_annual: string;
  annual_month: number | string;
  one_time: { month: string; amount: string }[];
}

// A payoff schedule: without extra payments (baseline) or with them.
interface Payoff {
  payoff_month: string | null;
  total_interest: number;
  never?: boolean;
  schedule: { month: string; balance: number }[];
  years: { year: number; principal: number; interest: number; balance: number }[];
}

// One mortgage in GET /api/mortgage-payoff.
interface MortgagePlan {
  account_id: string;
  name: string;
  /** Where its numbers come from: 'manual' for one you added yourself. */
  source: string;
  balance: number;
  interest_rate: number | null;
  monthly_payment: number | null;
  payment_from: string | null;
  missing: string[];
  is_preview: boolean;
  saved_plan: PayoffPlan;
  baseline: Payoff;
  with_plan: Payoff;
  savings: { interest_saved: number; months_sooner: number };
  leftover_idea: {
    amount: number;
    share_percent: number;
    typical_leftover: number;
    payoff_month: string | null;
    months_sooner: number;
    interest_saved: number;
  } | null;
}

// Form state from a saved plan, and back.
const toForm = (p: PayoffPlan): PayoffForm => ({
  extra_monthly: asText(p.extra_monthly),
  extra_annual: asText(p.extra_annual),
  annual_month: p.annual_month || 12,
  one_time: p.one_time.map((o) => ({ month: o.month, amount: asText(o.amount) })),
});
const fromForm = (f: PayoffForm): PayoffPlan => ({
  extra_monthly: Number(f.extra_monthly) || 0,
  extra_annual: Number(f.extra_annual) || 0,
  annual_month: Number(f.annual_month),
  one_time: f.one_time
    .filter((o) => o.month && Number(o.amount) > 0)
    .map((o) => ({ month: o.month, amount: Number(o.amount) })),
});
const same = (a: PayoffPlan, b: PayoffPlan) => JSON.stringify(a) === JSON.stringify(b);

// The payoff planner for every mortgage you have, under the mortgage cards.
export default function MortgagePayoffs({ navigate, onSaved }: { navigate: Navigate; onSaved?: () => void }) {
  const data = useApi<{ mortgages: MortgagePlan[] }>(() => api('/mortgage-payoff'), []);
  if (data.error) return <ErrorNote error={data.error} onRetry={data.reload} />;
  if (!data.data?.mortgages.length) return null;
  return data.data.mortgages.map((m) => (
    <MortgagePayoff
      key={m.account_id}
      initial={m}
      navigate={navigate}
      onSaved={() => {
        data.reload();
        onSaved?.();
      }}
    />
  ));
}

function MortgagePayoff({
  initial,
  navigate,
  onSaved,
}: {
  initial: MortgagePlan;
  navigate: Navigate;
  onSaved: () => void;
}) {
  const [form, setForm] = useState(() => toForm(initial.saved_plan));
  const [shown, setShown] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useError();
  const [showYears, setShowYears] = useState(false);
  const latest = useRef(0);

  const plan = fromForm(form);
  const dirty = !same(plan, initial.saved_plan);

  // Try the numbers as you type, without saving them.
  useEffect(() => {
    if (!dirty) {
      setShown(initial);
      return undefined;
    }
    const ticket = ++latest.current;
    const timer = setTimeout(async () => {
      try {
        const q = new URLSearchParams({
          account_id: initial.account_id,
          extra_monthly: String(plan.extra_monthly),
          extra_annual: String(plan.extra_annual),
          annual_month: String(plan.annual_month),
          one_time: JSON.stringify(plan.one_time),
        });
        const res = await api(`/mortgage-payoff?${q}`);
        const mine = res.mortgages.find((x: MortgagePlan) => x.account_id === initial.account_id);
        if (ticket === latest.current && mine) {
          setShown(mine);
          setError(null);
        }
      } catch (err) {
        if (ticket === latest.current) setError(err);
      }
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(plan), initial]);

  const set = (key: keyof PayoffForm) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setSaved(false);
    setForm({ ...form, [key]: key === 'annual_month' ? e.target.value : digits(e.target.value) });
  };
  const setOne = (i: number, key: 'month' | 'amount', value: string) => {
    setSaved(false);
    setForm({
      ...form,
      one_time: form.one_time.map((o, j) => (j === i ? { ...o, [key]: key === 'amount' ? digits(value) : value } : o)),
    });
  };
  const addOne = () =>
    setForm({ ...form, one_time: [...form.one_time, { month: shiftMonth(thisMonth(), 1), amount: '' }] });
  const removeOne = (i: number) => {
    setSaved(false);
    setForm({ ...form, one_time: form.one_time.filter((_, j) => j !== i) });
  };

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/mortgages/${encodeURIComponent(initial.account_id)}/plan`, { method: 'PUT', body: plan });
      setSaved(true);
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const m = shown;
  if (m.missing.length) {
    return (
      <section className="card">
        <h2>📉 Pay off {m.name} early</h2>
        <p className="note warn">
          Add the {m.missing.map((x) => (x === 'rate' ? 'interest rate' : 'monthly payment')).join(' and ')} for your
          mortgage to see when it's paid off and what extra payments would save.
        </p>
        <button
          className="secondary"
          onClick={() => navigate('settings/accounts', { from: 'insights', back: 'debt', edit: m.account_id })}
        >
          Go to account settings
        </button>
      </section>
    );
  }

  const base = m.baseline,
    now = m.with_plan,
    s = m.savings;
  const idea = m.leftover_idea;
  const points = now.schedule.map((p) => ({ y: p.balance, label: short(p.month) }));

  return (
    <section className="card">
      <h2>📉 Pay off {m.name} early</h2>
      <div className="stats three">
        <div>
          <span className="label">Paid off</span>
          <strong>{now.payoff_month ? short(now.payoff_month) : 'Never'}</strong>
        </div>
        <div>
          <span className="label">Interest left</span>
          <strong>{now.total_interest != null ? fmt0(now.total_interest) : '—'}</strong>
        </div>
        <div>
          <span className="label">You save</span>
          <strong className={s?.interest_saved > 0 ? 'pos' : ''}>
            {s?.interest_saved > 0 ? fmt0(s.interest_saved) : '$0'}
          </strong>
        </div>
      </div>
      <p className="muted small" style={{ marginTop: 10 }}>
        On schedule, {fmt0(m.balance)} at {m.interest_rate}% is paid off in{' '}
        {base.payoff_month ? monthLabel(base.payoff_month) : 'never'}
        {base.total_interest != null && <> with {fmt0(base.total_interest)} more in interest</>}.
        {s?.months_sooner > 0 && (
          <>
            {' '}
            {m.is_preview ? 'These' : 'Your'} extra payments finish it{' '}
            <strong>{duration(s.months_sooner)} sooner</strong>.
          </>
        )}
      </p>
      {now.never && (
        <p className="note error">
          <span>
            This payment doesn't cover the monthly interest, so the loan never shrinks. Check the rate and payment under{' '}
            <AccountSettingsLink back="debt" edit={m.account_id} />.
          </span>
        </p>
      )}
      {m.payment_from === 'payment_no_escrow' && (
        <p className="note warn">
          Planning with your full {fmt(m.monthly_payment)} payment.{' '}
          {/* Only a mortgage you added yourself has a place to type the escrow. */}
          {m.source === 'manual' ? (
            <>
              If part of it is escrow (taxes and insurance), add that under{' '}
              <AccountSettingsLink back="debt" edit={m.account_id} /> so only principal and interest count.
            </>
          ) : (
            'If part of it is escrow (taxes and insurance), paying it off takes longer than this says.'
          )}
        </p>
      )}

      {points.length > 1 && (
        <LineChart points={points} format={fmt0} label="Mortgage balance" height={110} defaultIndex={0} />
      )}

      <form className="form" onSubmit={save}>
        <label htmlFor={`mp-monthly-${m.account_id}`}>Extra each month on {m.name}</label>
        <div className="money-input">
          <span>$</span>
          <input
            id={`mp-monthly-${m.account_id}`}
            inputMode="decimal"
            placeholder="0"
            value={form.extra_monthly}
            onChange={set('extra_monthly')}
          />
        </div>

        <label htmlFor={`mp-annual-${m.account_id}`}>Extra once a year</label>
        <div className="payoff-annual">
          <div className="money-input">
            <span>$</span>
            <input
              id={`mp-annual-${m.account_id}`}
              inputMode="decimal"
              placeholder="0"
              value={form.extra_annual}
              onChange={set('extra_annual')}
            />
          </div>
          <select aria-label="Month for the yearly payment" value={form.annual_month} onChange={set('annual_month')}>
            {MONTHS.map((name, i) => (
              <option key={name} value={i + 1}>
                every {name}
              </option>
            ))}
          </select>
        </div>
        <p className="muted small">A tax refund or bonus works well here.</p>

        <span className="label-like">One-time payments</span>
        {form.one_time.map((o, i) => (
          <div className="payoff-lump" key={i}>
            <input
              type="month"
              aria-label="Month"
              value={o.month}
              min={thisMonth()}
              onChange={(e) => setOne(i, 'month', e.target.value)}
            />
            <div className="money-input">
              <span>$</span>
              <input
                aria-label="Amount"
                inputMode="decimal"
                placeholder="0"
                value={o.amount}
                onChange={(e) => setOne(i, 'amount', e.target.value)}
              />
            </div>
            <button type="button" className="icon-button" aria-label="Remove this payment" onClick={() => removeOne(i)}>
              ✕
            </button>
          </div>
        ))}
        {form.one_time.length < 12 && (
          <button type="button" className="link" onClick={addOne}>
            + Add a one-time payment
          </button>
        )}

        <ErrorNote error={error} />
        {dirty ? (
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save my plan'}
          </button>
        ) : (
          saved && <p className="muted small">Saved.</p>
        )}
        <p className="muted small">
          {m.saved_plan.extra_monthly > 0 || m.saved_plan.extra_annual > 0 || m.saved_plan.one_time.length
            ? 'Month end will suggest these extra payments when they come due. Ask your lender to put them toward principal.'
            : 'Save a plan and month end will remind you to make the extra payments when they come due.'}
        </p>
      </form>

      {idea && idea.months_sooner > 0 && idea.payoff_month && (
        <div className="note">
          You usually have about {fmt0(idea.typical_leftover)} left over each month. Putting {idea.share_percent}% of it
          ({fmt0(idea.amount)}) toward the mortgage as well would pay it off in {monthLabel(idea.payoff_month)},{' '}
          {duration(idea.months_sooner)} sooner, and save {fmt0(idea.interest_saved)} more in interest.
          <div>
            <button
              type="button"
              className="link"
              onClick={() => {
                setSaved(false);
                setForm({ ...form, extra_monthly: String((Number(form.extra_monthly) || 0) + idea.amount) });
              }}
            >
              Add {fmt0(idea.amount)} to my monthly extra
            </button>
          </div>
        </div>
      )}

      {now.years.length > 0 && (
        <>
          <button type="button" className="link" onClick={() => setShowYears(!showYears)}>
            {showYears ? 'Hide' : 'Show'} year by year
          </button>
          {showYears && (
            <table className="payoff-years">
              <thead>
                <tr>
                  <th>Year</th>
                  <th>Principal</th>
                  <th>Interest</th>
                  <th>Left</th>
                </tr>
              </thead>
              <tbody>
                {now.years.map((y) => (
                  <tr key={y.year}>
                    <td>{y.year}</td>
                    <td>{fmt0(y.principal)}</td>
                    <td>{fmt0(y.interest)}</td>
                    <td>{fmt0(y.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
