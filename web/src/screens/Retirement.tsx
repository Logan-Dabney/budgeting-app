import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { LineChart } from '../components/LineChart.tsx';
import { fmt0 } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';

const KEYS: (keyof RetirementPlan)[] = [
  'birth_year',
  'retire_age',
  'end_age',
  'return_pct',
  'inflation_pct',
  'withdrawal_pct',
  'annual_spending',
  'monthly_savings',
  'other_income',
  'other_income_age',
  'include_home',
  'include_cash',
];
// The planner's choices, as saved (null: use what the app works out).
type RetirementPlan = {
  birth_year: number | null;
  retire_age: number | null;
  end_age: number | null;
  return_pct: number | null;
  inflation_pct: number | null;
  withdrawal_pct: number | null;
  annual_spending: number | null;
  monthly_savings: number | null;
  other_income: number | null;
  other_income_age: number | null;
  include_home: boolean | null;
  include_cash: boolean | null;
};

// GET /api/retirement: the plan, what it's based on, and where it leads.
interface Retirement {
  saved_plan: RetirementPlan;
  plan: RetirementPlan;
  needs_birth_year: boolean;
  actuals: {
    investments: number;
    home_equity: number;
    spare_cash: number;
    spending: number;
    savings: number;
    savings_rate: number | null;
    months: number;
    to: string;
  };
  used: {
    start: number;
    annual_spending: number;
    monthly_savings: number;
    home_equity: number;
    spending_from: string;
    savings_from: string;
  };
  projection: {
    age: number;
    retire_age: number;
    fi_age: number | null;
    fi_year: number | null;
    fi_number: number;
    progress_pct: number;
    monthly_needed: number | null;
    at_retirement: number;
    lasts: boolean;
    depleted_age: number | null;
    real_return_pct: number;
    range: { low_return: number | null; high_return: number | null };
    points: { age: number; year: number; balance: number }[];
  };
}

const same = (a: RetirementPlan, b: RetirementPlan) => KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null));
const pick = (p: RetirementPlan) => Object.fromEntries(KEYS.map((k) => [k, p[k] ?? null])) as RetirementPlan;
const toQuery = (p: RetirementPlan) => new URLSearchParams(KEYS.map((k) => [k, p[k] == null ? '' : String(p[k])]));
const ageText = (a: number | null) => (a == null ? '—' : Number.isInteger(a) ? String(a) : a.toFixed(1));
const yearsMonths = (n: number) => {
  const y = Math.floor(n),
    m = Math.round((n - y) * 12);
  return [y && `${y} yr`, m && `${m} mo`].filter(Boolean).join(' ') || 'now';
};
const short = (n: number) =>
  Math.abs(n) >= 1e6
    ? `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 2)}M`
    : Math.abs(n) >= 1e3
      ? `$${Math.round(n / 1e3)}k`
      : fmt0(n);
const pct = (n: number) => `${Number(n.toFixed(2))}%`;

// Insights > Retire: when could you stop working, from what you have and save today.
export default function Retirement({ navigate }: { navigate: Navigate }) {
  const { data: initial, error, reload } = useApi<Retirement>(() => api('/retirement'), []);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!initial) return <LoadingRows label="Loading retirement" rows={5} />;
  return <Planner key={JSON.stringify(initial.saved_plan)} initial={initial} navigate={navigate} onSaved={reload} />;
}

function Planner({ initial, navigate, onSaved }: { initial: Retirement; navigate: Navigate; onSaved: () => void }) {
  // Opened with no yearly spending, so no number and no chart yet: the chart then shows up below the
  // sliders, since above them it would push away the one being dragged.
  const [chartBelow] = useState(initial.used.annual_spending <= 0);
  const [plan, setPlan] = useState(() => pick(initial.saved_plan));
  const [shown, setShown] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useError();
  const [birthText, setBirthText] = useState(
    initial.saved_plan.birth_year ? String(initial.saved_plan.birth_year) : '',
  );
  const latest = useRef(0);
  const dirty = !same(plan, initial.saved_plan);

  // Try the numbers as you slide, without saving them.
  useEffect(() => {
    if (!dirty) {
      setShown(initial);
      setError(null);
      return undefined;
    }
    const ticket = ++latest.current;
    const timer = setTimeout(async () => {
      try {
        const res = await api(`/retirement?${toQuery(plan)}`);
        if (ticket === latest.current) {
          setShown(res);
          setError(null);
        }
      } catch (err) {
        if (ticket === latest.current) setError(err);
      }
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(plan), initial]);

  const set = (key: keyof RetirementPlan, value: number | boolean | null) => setPlan((p) => ({ ...p, [key]: value }));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/retirement/plan', { method: 'PUT', body: plan });
      onSaved();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const { actuals: a, used, projection: p } = shown;
  const thisYear = new Date().getFullYear();
  const yearsAway = p.fi_age == null ? null : p.fi_age - p.age;
  const retireIndex = p.points.findIndex((x) => x.age === p.retire_age);
  const points = p.points.map((x) => ({ y: x.balance, label: `Age ${x.age} · ${x.year}` }));
  const savingsMax = Math.max(
    5000,
    Math.ceil((Math.max(a.savings, used.monthly_savings, p.monthly_needed ?? 0) * 2) / 500) * 500,
  );
  const spendMax = Math.max(100000, Math.ceil((Math.max(a.spending * 12, used.annual_spending) * 2) / 5000) * 5000);
  const noData = a.investments <= 0 && a.months === 0;
  // Without yearly spending there is no number to reach, and $0 of $0 would read as "done".
  const noNumber = used.annual_spending <= 0;
  const chart = (
    <section className="card">
      <div className="row-head">
        <h2>📈 Your money over time</h2>
        <span className="muted small">today's dollars</span>
      </div>
      <LineChart
        points={points}
        format={fmt0}
        label="Projected savings by age"
        height={150}
        markers={retireIndex > 0 ? [{ index: retireIndex }] : []}
        target={p.fi_number}
        targetLabel="Your number"
        defaultIndex={retireIndex > 0 ? retireIndex : null}
      />
      <div className="chart-legend muted small">
        <span>
          <i className="swatch line" /> Savings
        </span>
        <span>
          <i className="swatch target" /> Your number
        </span>
        {retireIndex > 0 && (
          <span>
            <i className="swatch marker" /> Retire at {p.retire_age}
          </span>
        )}
      </div>
      <p className="muted small" style={{ marginTop: 10 }}>
        If you retire at {p.retire_age} (the slider {chartBelow ? 'above' : 'below'}), you'd have about{' '}
        <strong>{fmt0(p.at_retirement)}</strong>.{' '}
        {p.lasts ? (
          <>
            Spending {fmt0(used.annual_spending)} a year from {p.retire_age}, it lasts past{' '}
            {plan.end_age ?? initial.plan.end_age}.
          </>
        ) : (
          <>
            Spending {fmt0(used.annual_spending)} a year from {p.retire_age}, it{' '}
            <strong className="neg">runs out at about {ageText(p.depleted_age)}</strong>.
          </>
        )}
      </p>
    </section>
  );

  return (
    <>
      <section className="hero retire-hero">
        {noNumber ? (
          <>
            <span className="label">When could you retire?</span>
            <strong>Not known yet</strong>
            <span className="muted">
              It depends on what you spend in a year. Add your accounts, or set “Spend each year in retirement” below.
            </span>
          </>
        ) : yearsAway == null ? (
          <>
            <span className="label">Your savings reach your number</span>
            <strong>Not yet</strong>
            <span className="muted">
              At these numbers your savings never reach {short(p.fi_number)}. Try saving more or spending less below.
            </span>
          </>
        ) : (
          <>
            <span className="label">
              {yearsAway <= 0 ? 'Your savings have reached your number' : 'Your savings reach your number at'}
            </span>
            <strong>{yearsAway <= 0 ? 'Now' : `Age ${ageText(p.fi_age)}`}</strong>
            <span className="muted">
              {yearsAway <= 0
                ? `${short(p.fi_number)} covers ${fmt0(used.annual_spending)} a year${shown.plan.other_income ? ' with your other income' : ''} at a ${pct(shown.plan.withdrawal_pct ?? 4)} withdrawal rate.`
                : `In ${p.fi_year}, ${yearsMonths(yearsAway)} from now. ${short(p.fi_number)} covers ${fmt0(used.annual_spending)} a year${shown.plan.other_income ? ' with your other income' : ''} at a ${pct(shown.plan.withdrawal_pct ?? 4)} withdrawal rate.`}
            </span>
          </>
        )}
        {/* Kept while there is no number, so the sliders below don't move once there is one. */}
        <div className="hero-pills">
          <span className="hero-pill">
            Your number<b>{noNumber ? '–' : short(p.fi_number)}</b>
          </span>
          <span className="hero-pill">
            Saved so far<b>{noNumber ? '–' : `${p.progress_pct}%`}</b>
          </span>
        </div>
        <div className="retire-progress" aria-hidden="true">
          <div style={{ width: `${noNumber ? 0 : p.progress_pct}%` }} />
        </div>
      </section>

      {initial.needs_birth_year && (
        <section className="card">
          <h2>🎂 What year were you born?</h2>
          <p className="muted small">Until you add it, the plan assumes you're 30.</p>
          <div className="retire-inline">
            <input
              inputMode="numeric"
              placeholder="e.g. 1994"
              aria-label="Birth year"
              value={birthText}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, '').slice(0, 4);
                setBirthText(v);
                const n = Number(v);
                set('birth_year', v.length === 4 && n >= 1920 && n <= thisYear - 16 ? n : null);
              }}
            />
          </div>
        </section>
      )}

      {noData && (
        <p className="note warn">
          Link your brokerage and bank accounts so this can start from what you really have and save.{' '}
          <button
            className="as-link"
            onClick={() => navigate('settings/accounts', { from: 'insights', back: 'retire' })}
          >
            Go to account settings
          </button>
        </p>
      )}

      {/* Dragged down to $0, it stays, so the slider doesn't jump. */}
      {!chartBelow && chart}

      <section className="card">
        <h2>🎚️ Try your numbers</h2>
        <Slider
          label="Retire at age"
          value={plan.retire_age}
          min={Math.max(30, Math.ceil(p.age))}
          max={80}
          step={1}
          show={(v) => `${v}`}
          onChange={(v) => set('retire_age', v)}
        />
        <Slider
          label="Save each month"
          value={used.monthly_savings}
          min={0}
          max={savingsMax}
          step={50}
          show={fmt0}
          onChange={(v) => set('monthly_savings', v)}
          hint={
            used.savings_from === 'actual' ? (
              a.months ? (
                `What you've saved on average the last ${a.months} months${a.savings_rate != null ? ` (${a.savings_rate}% of income)` : ''}.`
              ) : (
                'No income or spending history yet.'
              )
            ) : a.months ? (
              <>
                You actually save about {fmt0(Math.max(0, a.savings))}.{' '}
                <button className="link" onClick={() => set('monthly_savings', null)}>
                  Use that
                </button>
              </>
            ) : null
          }
        />
        <Slider
          label="Spend each year in retirement"
          value={used.annual_spending}
          min={0}
          max={spendMax}
          step={1000}
          show={fmt0}
          onChange={(v) => set('annual_spending', v)}
          hint={
            used.spending_from === 'actual' ? (
              a.months ? (
                'What you spend today. Many people spend a bit less once the mortgage is gone.'
              ) : null
            ) : a.months ? (
              <>
                You spend about {fmt0(a.spending * 12)} a year now.{' '}
                <button className="link" onClick={() => set('annual_spending', null)}>
                  Use that
                </button>
              </>
            ) : null
          }
        />
        <Slider
          label="Yearly return"
          value={plan.return_pct}
          min={2}
          max={12}
          step={0.5}
          show={pct}
          onChange={(v) => set('return_pct', v)}
          hint="A mostly-stock portfolio has averaged around 7–10% a year before inflation, with big swings."
        />
        <Slider
          label="Inflation"
          value={plan.inflation_pct}
          min={0}
          max={6}
          step={0.5}
          show={pct}
          onChange={(v) => set('inflation_pct', v)}
        />
        <Slider
          label="Withdrawal rate"
          value={plan.withdrawal_pct}
          min={3}
          max={6}
          step={0.25}
          show={pct}
          onChange={(v) => set('withdrawal_pct', v)}
          hint="4% is the common rule of thumb. Lower is safer for an early or long retirement."
        />
      </section>

      {chartBelow && !noNumber && chart}

      <section className="card">
        <h2>🧩 Also count</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={plan.include_home ?? undefined}
            onChange={(e) => set('include_home', e.target.checked)}
          />
          <span>
            Home equity{a.home_equity != null ? ` (${fmt0(Math.max(0, a.home_equity))})` : ''}, as if you sell or
            downsize when you retire
          </span>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={plan.include_cash ?? undefined}
            onChange={(e) => set('include_cash', e.target.checked)}
          />
          <span>Cash beyond 3 months of spending ({fmt0(a.spare_cash)})</span>
        </label>
        <div className="form">
          <label htmlFor="ret-ss">Social Security or pension, per year (today's dollars)</label>
          <div className="retire-two">
            <div className="money-input">
              <span>$</span>
              <input
                id="ret-ss"
                inputMode="numeric"
                placeholder="0"
                value={plan.other_income ? String(plan.other_income) : ''}
                onChange={(e) => set('other_income', Number(e.target.value.replace(/\D/g, '')) || 0)}
              />
            </div>
            <select
              aria-label="Starting age"
              value={plan.other_income_age ?? undefined}
              onChange={(e) => set('other_income_age', Number(e.target.value))}
            >
              {[62, 63, 64, 65, 66, 67, 68, 69, 70].map((n) => (
                <option key={n} value={n}>
                  from age {n}
                </option>
              ))}
            </select>
          </div>
          <p className="muted small">Find your estimate in your my Social Security account at ssa.gov.</p>
          {!initial.needs_birth_year && (
            <>
              <label htmlFor="ret-born">Birth year</label>
              <input
                id="ret-born"
                inputMode="numeric"
                value={birthText}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, '').slice(0, 4);
                  setBirthText(v);
                  const n = Number(v);
                  if (v.length === 4 && n >= 1920 && n <= thisYear - 16) set('birth_year', n);
                }}
              />
            </>
          )}
        </div>
      </section>

      {!noNumber && (
        <section className="card">
          <h2>💡 What moves the date</h2>
          <ul className="callouts">
            {p.monthly_needed != null && (
              <li>
                <span aria-hidden="true">🎯</span>
                <span>
                  {p.monthly_needed <= used.monthly_savings ? (
                    <>
                      To retire at {p.retire_age} you need about {fmt0(p.monthly_needed)} a month. You're saving{' '}
                      {fmt0(used.monthly_savings)}, so you're on track.
                    </>
                  ) : (
                    <>
                      To retire at {p.retire_age}, save about <strong>{fmt0(p.monthly_needed)}</strong> a month,{' '}
                      {fmt0(p.monthly_needed - used.monthly_savings)} more than now.
                    </>
                  )}
                </span>
              </li>
            )}
            <li>
              <span aria-hidden="true">📊</span>
              <span>
                With returns 2 points lower you'd get there at{' '}
                {ageText(p.range.low_return) === '—' ? 'no age' : ageText(p.range.low_return)}; 2 points higher, at{' '}
                {ageText(p.range.high_return)}.
              </span>
            </li>
            <li>
              <span aria-hidden="true">✂️</span>
              <span>
                Every $1,000 a year less you plan to spend lowers your number by{' '}
                {fmt0(1000 / ((plan.withdrawal_pct ?? 0) / 100))}.
              </span>
            </li>
          </ul>
        </section>
      )}

      <ErrorNote error={error} />
      {dirty && (
        <div className="retire-save">
          <span className="muted small">Not saved yet. Leaving this view drops your changes.</span>
          <button className="primary" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : 'Save my plan'}
          </button>
          <button
            className="link"
            onClick={() => {
              setPlan(pick(initial.saved_plan));
              setBirthText(initial.saved_plan.birth_year ? String(initial.saved_plan.birth_year) : '');
            }}
          >
            Undo changes
          </button>
        </div>
      )}

      <p className="muted small center">
        An estimate to plan with, not financial advice. Starts from {fmt0(used.start)} invested
        {used.home_equity ? ` plus ${fmt0(used.home_equity)} of home equity` : ''}, grows at {p.real_return_pct}% a year
        after inflation, and assumes steady returns. Real markets go up and down, and taxes aren't included.
      </p>
    </>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  show,
  onChange,
  hint,
}: {
  label: string;
  value: number | null;
  min: number;
  max: number;
  step: number;
  show: (value: number) => string;
  onChange: (value: number) => void;
  hint?: ReactNode;
}) {
  const id = `ret-${label.replace(/\W+/g, '-').toLowerCase()}`;
  const v = Math.min(max, Math.max(min, value ?? min));
  return (
    <div className="slider">
      <div className="slider-head">
        <label htmlFor={id}>{label}</label>
        <strong>{show(value ?? min)}</strong>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={v}
        style={{ '--fill': `${((v - min) / (max - min)) * 100}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint && <p className="muted small">{hint}</p>}
    </div>
  );
}
