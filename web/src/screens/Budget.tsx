import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { MonthPicker } from '../components/MonthPicker.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { Bar } from '../components/Bar.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { CategoryIcon } from '../components/CategoryIcon.tsx';
import { AlertsBell } from '../components/AlertsBell.tsx';
import { FundsCard } from '../components/FundsCard.tsx';
import { SpendingBudgetsSheet } from '../components/SpendingBudgetsSheet.tsx';
import { shortDate, thisMonth } from '../utils/dates.ts';
import { fmt, fmt0 } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import type { BudgetAmount, MonthProjection, SuggestedBudgets } from '../../../shared/types/budget.ts';

// A category's line in GET /api/summary.
interface BudgetCategory {
  id: number;
  name: string;
  kind: string;
  budget: number;
  spent: number;
  remaining: number;
  from_funds: number;
}

// GET /api/summary: the month's totals and every category.
type BudgetSummary = {
  income: number;
  spent: number;
  budgeted: number;
  leftover: number;
  from_funds: number;
  categories: BudgetCategory[];
  /** Where this month is heading; only for this month, from the 5th on. */
  projected?: MonthProjection;
};

export default function Budget({ navigate }: { navigate: Navigate }) {
  const [month, setMonth] = useState(thisMonth());
  const { data, error, reload } = useApi<BudgetSummary>(() => api(`/summary?month=${month}`), [month]);
  const [editing, setEditing] = useState<BudgetCategory | null>(null);
  // Budgets from spending: the averages don't depend on the month shown, so they load once.
  const { data: suggested, reload: reloadSuggested } = useApi<SuggestedBudgets>(
    () => api('/budgets/suggested?months=3'),
    [],
  );
  const [fromSpending, setFromSpending] = useState(false);

  const shown = (c: BudgetCategory) => c.budget > 0 || c.spent !== 0 || c.from_funds;
  const expenses = data?.categories.filter((c) => c.kind === 'expense' && shown(c)) ?? [];
  const unbudgeted = data?.categories.filter((c) => c.kind === 'expense' && !shown(c)) ?? [];
  // Offered up front while most categories you spend in have no budget; otherwise a small link.
  const suggestions = suggested?.categories ?? [];
  const mostUnbudgeted = suggestions.filter((c) => c.budget === 0).length > suggestions.length / 2;
  const averageOf = (id: number) => suggestions.find((c) => c.category_id === id)?.suggested;

  const saveFromSpending = async (budgets: BudgetAmount[]) => {
    // From this month on, whichever month is on screen.
    await api(`/budgets/${thisMonth()}`, { method: 'PUT', body: { budgets } });
    setFromSpending(false);
    reload();
    reloadSuggested();
  };

  return (
    <>
      <Header title="Budget">
        <AlertsBell />
      </Header>
      <MonthPicker month={month} onChange={setMonth} />
      <ErrorNote error={error} onRetry={reload} />
      {data && (
        <>
          <section className="card hero">
            <div className="budget-hero">
              <div className="hero-text">
                <span className="label">{data.leftover < 0 ? 'Over by' : 'Left over'}</span>
                <strong>{fmt0(Math.abs(data.leftover))}</strong>
                <span className="muted small">
                  {fmt0(data.income)} in, {fmt0(data.spent)} spent
                </span>
              </div>
              <Ring spent={data.spent} budget={data.budgeted} />
            </div>
            {data.projected && <OnTrack projected={data.projected} />}
            {data.budgeted > 0 && (
              <div className="hero-pills">
                <span className="hero-pill">
                  Budgeted<b>{fmt0(data.budgeted)}</b>
                </span>
                <span className="hero-pill">
                  {data.spent > data.budgeted ? 'Over budget' : 'Budget left'}
                  <b>{fmt0(Math.abs(data.budgeted - data.spent))}</b>
                </span>
              </div>
            )}
          </section>
          <section className="card">
            <div className="row-head">
              <h2>Spending by category</h2>
              <span className="muted">
                {fmt0(data.spent)} of {fmt0(data.budgeted)}
              </span>
            </div>
            {suggestions.length > 0 && mostUnbudgeted && (
              <button className="secondary" onClick={() => setFromSpending(true)}>
                Set budgets from spending
              </button>
            )}
            <ul className="list">
              {expenses.map((c) => (
                <li key={c.id}>
                  <button className="cat-row cat-head" onClick={() => setEditing(c)}>
                    <CategoryIcon name={c.name} />
                    <div className="cat-body">
                      <div className="cat-line">
                        <span>{c.name}</span>
                        <span className={c.remaining < 0 ? 'neg' : 'muted'}>
                          {c.budget > 0
                            ? c.remaining < 0
                              ? `${fmt0(-c.remaining)} over`
                              : `${fmt0(c.remaining)} left`
                            : `${fmt0(c.spent)} spent`}
                        </span>
                      </div>
                      <Bar value={c.spent} max={c.budget} over={c.remaining < 0} />
                      <div className="cat-sub muted">
                        {fmt(c.spent)}
                        {c.budget > 0 ? ` of ${fmt0(c.budget)}` : ', no budget set'}
                        {c.from_funds ? ` · ${fmt0(c.from_funds)} from funds` : ''}
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            {expenses.length === 0 && (
              <p className="empty">Nothing yet. Link an account under Accounts, then set budgets here.</p>
            )}
            {unbudgeted.length > 0 && (
              <details className="more">
                <summary>{unbudgeted.length} categories with no budget or spending</summary>
                <ul className="chips">
                  {unbudgeted.map((c) => (
                    <li key={c.id}>
                      <button className="chip" onClick={() => setEditing(c)}>
                        {c.name}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {data.from_funds > 0 && (
              <p className="muted small">
                {fmt0(data.from_funds)} was paid from sinking funds, so it doesn't count against these budgets.
              </p>
            )}
            {suggestions.length > 0 && !mostUnbudgeted && (
              <button className="link" onClick={() => setFromSpending(true)}>
                Set budgets from spending
              </button>
            )}
          </section>
          <FundsCard />
        </>
      )}
      {editing && (
        <EditBudget
          month={month}
          category={editing}
          average={averageOf(editing.id)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
          onShow={() => navigate('activity', { category_id: editing.id, month })}
        />
      )}
      {fromSpending && suggested && (
        <SpendingBudgetsSheet suggested={suggested} onClose={() => setFromSpending(false)} onSave={saveFromSpending} />
      )}
    </>
  );
}

// "At this pace you'll have about $640 left on Nov 30."
function OnTrack({ projected }: { projected: MonthProjection }) {
  const over = projected.leftover < 0;
  return (
    <p className="on-track">
      At this pace you'll {over ? 'be' : 'have'} about <b>{fmt0(Math.abs(projected.leftover))}</b>{' '}
      {over ? 'over' : 'left'} on {shortDate(projected.date)}.
    </p>
  );
}

// How much of the month's budget is spent, as a ring.
function Ring({ spent, budget }: { spent: number; budget: number }) {
  const r = 46;
  const c = 2 * Math.PI * r;
  const pct = budget > 0 ? spent / budget : 0;
  const shown = Math.min(1, pct);
  const [drawn, setDrawn] = useState(0);
  // Fill the ring once it's on screen, so it sweeps around.
  useEffect(() => {
    const id = requestAnimationFrame(() => setDrawn(shown));
    return () => cancelAnimationFrame(id);
  }, [shown]);
  return (
    <div
      className="ring"
      role="img"
      aria-label={budget > 0 ? `${Math.round(pct * 100)}% of budget spent` : 'No budget set'}
    >
      <svg viewBox="0 0 112 112">
        <circle className="track" cx="56" cy="56" r={r} />
        <circle
          className={pct > 1 ? 'fill over' : 'fill'}
          cx="56"
          cy="56"
          r={r}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - drawn)}
        />
      </svg>
      <div className="ring-label" aria-hidden="true">
        <div>
          <b>{budget > 0 ? `${Math.round(pct * 100)}%` : '–'}</b>
          <span>{budget > 0 ? 'spent' : 'no budget'}</span>
        </div>
      </div>
    </div>
  );
}

function EditBudget({
  month,
  category,
  average,
  onClose,
  onSaved,
  onShow,
}: {
  month: string;
  category: BudgetCategory;
  /** The category's average spending as a budget (budgets from spending), when it has spending. */
  average?: number;
  onClose: () => void;
  onSaved: () => void;
  onShow: () => void;
}) {
  const [amount, setAmount] = useState(String(category.budget || ''));
  const [everyMonth, setEveryMonth] = useState(true);
  const [error, setError] = useError();

  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const value = Number(amount) || 0;
      if (everyMonth) await api(`/categories/${category.id}`, { method: 'PUT', body: { monthly_budget: value } });
      await api(`/budgets/${month}/${category.id}`, { method: 'PUT', body: { amount: value } });
      onSaved();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <Sheet title={category.name} onClose={onClose}>
      <form onSubmit={save} className="form">
        <label htmlFor="budget-amount">Monthly budget</label>
        <div className="money-input">
          <span>$</span>
          <input
            id="budget-amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            autoFocus
          />
        </div>
        {average !== undefined && (
          <button type="button" className="link" onClick={() => setAmount(String(average))}>
            Use my average ({fmt0(average)})
          </button>
        )}
        <label className="check">
          <input type="checkbox" checked={everyMonth} onChange={(e) => setEveryMonth(e.target.checked)} />
          Use this for future months too
        </label>
        <ErrorNote error={error} />
        <button className="primary">Save</button>
        <button type="button" className="secondary" onClick={onShow}>
          See {category.name} transactions
        </button>
      </form>
    </Sheet>
  );
}
