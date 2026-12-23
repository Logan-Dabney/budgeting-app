import { useEffect, useState } from 'react';
import type { ComponentProps } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { AccountSettingsLink } from '../components/AccountSettingsLink.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { CardError } from '../components/CardError.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { Empty } from '../components/Empty.tsx';
import { LineChart } from '../components/LineChart.tsx';
import { Bar } from '../components/Bar.tsx';
import { DebtTermsSheet } from '../components/DebtTermsSheet.tsx';
import MortgagePayoffs from './MortgagePayoff.tsx';
import { monthLabel, longDate } from '../utils/dates.ts';
import { fmt, fmt0, plural } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import type { MonthEndDebt } from '../../../shared/types/debt.ts';

const short = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};
const duration = (months: number | null) => {
  if (months == null) return 'never';
  const y = Math.floor(months / 12),
    m = months % 12;
  return [y && `${y} yr`, m && `${m} mo`].filter(Boolean).join(' ') || 'this month';
};

const STRATEGY_TEXT: Record<string, string> = {
  avalanche: 'Highest interest rate first. Pays the least interest overall.',
  snowball: 'Smallest balance first. Knocks out whole debts sooner, which keeps you going.',
};

// Why month end passes over a debt the payoff order lists.
const leftOutText = ({ name, reason }: MonthEndDebt['left_out'][number], minRate: number | undefined) =>
  reason === 'own_payoff_plan'
    ? `${name} gets its extra from its payoff plan instead.`
    : `${name} is under ${minRate}% APR, so month end leaves it to its minimum.`;

// Your home's value next to what you owe on it. The value comes from a
// monthly RentCast estimate, or from what you typed in.
// A home in GET /api/homes.
interface Home {
  account_id: string;
  name: string;
  source: string;
  value: number;
  owed: number;
  equity: number;
  equity_percent: number | null;
  auto_update: boolean | number;
  estimated_at: string | null;
  next_estimate: string | null;
  last_error: string | null;
  range: { low: number; high: number } | null;
  comparables: number | null;
  rentcast_facts: {
    bedrooms: number | null;
    bathrooms: number | null;
    square_footage: number | null;
    year_built: number | null;
    last_sale_price: number | null;
    last_sale_date: string | null;
  } | null;
}

export function HomeEquity({
  data,
  reload,
  navigate,
}: {
  data: {
    homes: Home[];
    auto_available: boolean;
    usage: { used: number; limit: number; left: number } | null;
  } | null;
  reload: () => Promise<void>;
  navigate: Navigate;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useError();
  if (!data?.homes.length) return null;
  const refresh = async (id: string) => {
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
            <dd>{longDate(h.estimated_at)}</dd>
          </div>
        )}
        {h.next_estimate && (
          <div>
            <dt>Next estimate</dt>
            <dd>{longDate(h.next_estimate)}</dd>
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
          under <AccountSettingsLink back="debt" edit={h.account_id} />.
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
            ? 'Add the address and turn on automatic updates (Settings › Accounts, tap the home) to keep this current.'
            : 'You set this value. Update it from Settings › Accounts any time.'}
        </p>
      )}
      {!h.auto_update && (
        <button className="link" onClick={() => navigate('settings/accounts', { from: 'insights', back: 'debt' })}>
          Go to account settings
        </button>
      )}
    </section>
  ));
}

// Your mortgage, kept current for you: from the lender through Plaid, or
// from the payments we spot if you added it yourself.
// A mortgage in GET /api/mortgages.
interface Mortgage {
  account_id: string;
  name: string;
  source: string;
  institution: string | null;
  balance: number;
  balance_as_of: string | null;
  interest_rate: number | null;
  rate_type: string | null;
  needs_rate: boolean;
  monthly_payment: number | null;
  principal_and_interest: number | null;
  escrow_monthly: number | null;
  escrow_balance: number | null;
  next_payment_due: string | null;
  past_due_amount: number | null;
  last_payment: { amount: number; date: string } | null;
  maturity_date: string | null;
  origination_principal: number | null;
  paid_off_percent: number | null;
  ytd_interest_paid: number | null;
  payments_since: number | null;
}

export function Mortgages({
  data,
  navigate,
}: {
  data: { mortgages: Mortgage[]; unassigned_payments: { name: string; amount: number; date: string }[] } | null;
  navigate: Navigate;
}) {
  if (!data) return null;
  const { mortgages, unassigned_payments: unassigned } = data;
  if (mortgages.length === 0) {
    if (!unassigned?.length) return null;
    const p = unassigned[0];
    return (
      <section className="card">
        <h2>🏠 Mortgage</h2>
        <p className="note">
          We see mortgage payments ({fmt0(p.amount)} to {p.name} on {longDate(p.date)}) but no mortgage. Link your
          lender, or add it yourself, and its balance will keep itself up to date.
        </p>
        <button className="secondary" onClick={() => navigate('settings/accounts', { from: 'insights', back: 'debt' })}>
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
      {m.past_due_amount != null && m.past_due_amount > 0 && (
        <p className="note error">{fmt(m.past_due_amount)} is past due.</p>
      )}
      <dl className="facts" style={{ marginTop: 12 }}>
        {m.next_payment_due && (
          <div>
            <dt>Next payment due</dt>
            <dd>{longDate(m.next_payment_due)}</dd>
          </div>
        )}
        {m.last_payment && (
          <div>
            <dt>Last payment</dt>
            <dd>
              {fmt(m.last_payment.amount)} · {longDate(m.last_payment.date)}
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
            <dd>{longDate(m.maturity_date)}</dd>
          </div>
        )}
      </dl>
      {m.source === 'plaid' && (
        <p className="muted small">Updates from {m.institution || 'your lender'} every sync. Nothing to type in.</p>
      )}
      {m.source === 'manual' && (
        <p className="muted small">
          {m.needs_rate
            ? 'Add the interest rate, so each payment can bring the balance down, under '
            : `You set the balance on ${longDate(m.balance_as_of)}. ${m.payments_since ? `${plural(m.payments_since, 'payment')} since have` : 'Each mortgage payment from your bank will have'} its principal taken off. Correct it any time under `}
          <AccountSettingsLink back="debt" edit={m.account_id} />.
        </p>
      )}
    </section>
  ));
}

export default function Debt({ navigate }: { navigate: Navigate }) {
  const settings = useApi(() => api('/settings'), []);
  const mortgages = useApi(() => api('/mortgages'), []);
  const homes = useApi(() => api('/homes'), []);
  // Worked out on the server from the saved plan, the same way month end does (allocation-service.ts).
  const monthEnd = useApi<MonthEndDebt>(() => api('/month-end-debt'), []);
  const [strategy, setStrategy] = useState<string | null>(null);
  const [extra, setExtra] = useState('');
  const [query, setQuery] = useState<Record<string, string | number | null> | null>(null);
  const plan = useApi(
    () => (query ? api(`/debt-plan?${new URLSearchParams(query as Record<string, string>)}`) : Promise.resolve(null)),
    [query && JSON.stringify(query)],
  );
  const [editing, setEditing] = useState<ComponentProps<typeof DebtTermsSheet>['debt'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useError();

  useEffect(() => {
    if (!settings.data || strategy) return;
    setStrategy(settings.data.debtStrategy);
    setExtra(String(settings.data.debtExtra || ''));
    setQuery({ strategy: settings.data.debtStrategy, extra: settings.data.debtExtra || 0 });
  }, [settings.data, strategy]);

  // Try a strategy or an extra amount without saving it, as the mortgage plan does.
  useEffect(() => {
    if (!strategy) return undefined;
    const timer = setTimeout(() => setQuery({ strategy, extra: Number(extra) || 0 }), 350);
    return () => clearTimeout(timer);
  }, [strategy, extra]);

  const dirty =
    !!settings.data &&
    !!strategy &&
    (strategy !== settings.data.debtStrategy || (Number(extra) || 0) !== (Number(settings.data.debtExtra) || 0));

  // Save the plan so month end and the next visit use it.
  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      await api('/settings', { method: 'PUT', body: { debtStrategy: strategy, debtExtra: Number(extra) || 0 } });
      // Month end's debt follows the saved strategy.
      await Promise.all([settings.reload(), monthEnd.reload()]);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  // Home and mortgage cards hide themselves with nothing to show, so a failed load says so in their place.
  const homeCards = (
    <>
      {homes.error ? (
        <CardError title="Home equity" error={homes.error} onRetry={homes.reload} />
      ) : (
        <HomeEquity data={homes.data} reload={homes.reload} navigate={navigate} />
      )}
      {mortgages.error ? (
        <CardError title="Mortgage" error={mortgages.error} onRetry={mortgages.reload} />
      ) : (
        <Mortgages data={mortgages.data} navigate={navigate} />
      )}
      <MortgagePayoffs navigate={navigate} />
    </>
  );

  const d = plan.data;
  // Without the settings there is no plan to ask for, so a retry asks for them again.
  if (settings.error) return <ErrorNote error={settings.error} onRetry={settings.reload} />;
  if (plan.error) return <ErrorNote error={plan.error} onRetry={plan.reload} />;
  if (!d) return <LoadingRows label="Loading debt" rows={5} />;
  if (d.debts.length === 0) {
    return (
      <>
        <section className="card">
          <h2>Debt payoff</h2>
          <Empty>
            No cards or loans with a balance. If you have a loan that isn't linked, add it under Settings › Accounts.
          </Empty>
          <button
            className="secondary"
            onClick={() => navigate('settings/accounts', { from: 'insights', back: 'debt' })}
          >
            Go to account settings
          </button>
        </section>
        {homeCards}
      </>
    );
  }

  const p = d.plans[d.strategy];
  const other = d.plans[d.strategy === 'avalanche' ? 'snowball' : 'avalanche'];
  const points = p.schedule.map((s: { month: string; balance: number }) => ({ y: s.balance, label: short(s.month) }));
  const cmp = d.compared_to_minimums;
  // The debts listed ahead of month end's that it leaves out, so the footer can say why the two differ.
  const me = monthEnd.data;
  const meAt = me?.debt ? p.order.findIndex((o: { account_id: string }) => o.account_id === me.debt?.account_id) : -1;
  const skipped: MonthEndDebt['left_out'] = me
    ? p.order
        .slice(0, meAt < 0 ? undefined : meAt)
        .flatMap((o: { account_id: string }) => me.left_out.filter((l) => l.account_id === o.account_id))
    : [];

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
        {d.debts.length > 1 && d.debts.some((x: { subtype: string | null }) => x.subtype === 'mortgage') && (
          <span className="muted small">
            This date assumes each payment you free up moves to the next debt, so the mortgage finishes sooner here than
            on its own schedule below.
          </span>
        )}
      </section>

      {homeCards}

      <section className="card">
        <h2>Your plan</h2>
        <div className="segmented wide" role="group" aria-label="Strategy">
          {['avalanche', 'snowball'].map((s) => (
            <button
              key={s}
              className={strategy === s ? 'on' : ''}
              aria-pressed={strategy === s}
              onClick={() => setStrategy(s)}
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
            save();
          }}
        >
          <label htmlFor="debt-extra">Extra each month across all your debts</label>
          <div className="money-input">
            <span>$</span>
            <input
              id="debt-extra"
              inputMode="decimal"
              value={extra}
              onChange={(e) => setExtra(e.target.value.replace(/[^0-9.]/g, ''))}
              placeholder="0"
            />
          </div>
          <p className="muted small">
            On top of every minimum. It goes to number 1 in the payoff order
            {d.debts.some((x: { subtype: string | null }) => x.subtype === 'mortgage')
              ? ', and is separate from any extra in your mortgage’s own plan above'
              : ''}
            .
          </p>
          <ErrorNote error={error} />
          {dirty ? (
            <button className="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save my plan'}
            </button>
          ) : (
            <p className="muted small">Plan saved. Month end uses it.</p>
          )}
        </form>
        {points.length > 1 && (
          <LineChart points={points} format={fmt0} label="Total debt over time" height={110} defaultIndex={0} />
        )}
      </section>

      <section className="card">
        <h2>Payoff order</h2>
        <p className="muted small">
          {d.strategy === 'avalanche' ? 'Highest rate first.' : 'Smallest balance first.'} Pay the minimum on
          everything, and put anything extra toward number 1. When it's paid off, its payment moves to the next one.
        </p>
        <ol className="list payoff">
          {p.order.map((o: { account_id: string; paid_off_month: string | null }, i: number) => {
            const debt = d.debts.find((x: { account_id: string }) => x.account_id === o.account_id);
            return (
              <li key={o.account_id}>
                <button className="cat-row" onClick={() => setEditing(debt)}>
                  <div className="cat-line">
                    <span>
                      <span className="step">{i + 1}</span>
                      {debt.name}
                      {i === 0 && <span className="tag">Pay extra here</span>}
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
        {dirty ? (
          <p className="muted small">Save your plan and month end will follow it.</p>
        ) : monthEnd.error ? (
          <ErrorNote error={monthEnd.error} onRetry={monthEnd.reload} />
        ) : (
          me && (
            <p className="muted small">
              {me.debt
                ? `Month end suggests putting part of your leftover toward ${me.debt.name}.`
                : 'Month end doesn’t suggest an extra payment on any of these.'}
              {skipped.map((l) => ` ${leftOutText(l, settings.data?.debtMinRate)}`).join('')}
            </p>
          )
        )}
      </section>

      {editing && (
        <DebtTermsSheet
          debt={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            plan.reload();
            // A new rate can change which debt month end aims at.
            monthEnd.reload();
          }}
        />
      )}
    </>
  );
}
