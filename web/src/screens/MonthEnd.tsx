import { useState } from 'react';
import type { MonthOwed } from '../../../shared/types/owed.ts';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { Header } from '../components/Header.tsx';
import { ToCheckNote } from '../components/ToCheckNote.tsx';
import { UncategorizedNote } from '../components/UncategorizedNote.tsx';
import { MonthPicker } from '../components/MonthPicker.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { OwedMonthNote } from '../components/OwedMonthNote.tsx';
import { Empty } from '../components/Empty.tsx';
import { thisMonth, shiftMonth, monthLabel, shortDate } from '../utils/dates.ts';
import { fmt0, keepAmountChars } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import { useMonthParam } from '../hooks/useMonthParam.ts';
import { planEditKey, usePlanEdits } from '../hooks/usePlanEdits.ts';

const TYPE_LABEL: Record<string, string> = {
  raise_budget: 'Raise',
  goal: 'Goal',
  debt: 'Debt',
  invest: 'Invest',
  savings: 'Save',
  fund: 'Fund',
};

// GET /api/months/:month/suggestions: where the month's leftover could go, or what it was short by.
type AllocationPlan = {
  summary: {
    month: string;
    income: number;
    spent: number;
    rolled_over: number;
    uncategorized_in: number;
    categories: { id: number; name: string }[];
  };
  leftover: number;
  owed: MonthOwed;
  /** What rollover categories keep for next month, with each charge counted in full. Left out of `leftover`. */
  kept_in_rollover: number;
  suggestions: {
    type: string;
    target_id: number | string | null;
    label: string;
    amount: number;
    reason: string;
    budget_now?: number;
  }[];
  // What was already applied for the month (only when there was a leftover).
  applied?: { id: number; label: string; amount: number }[];
  // Only when nothing was left over.
  shortfall?: { amount: number; message: string };
};

// A suggestion for where the leftover goes, as it's being edited.
interface Row {
  type: string;
  target_id: number | string | null;
  label: string;
  reason: string;
  /** For a raised budget: what it is before the raise. */
  budget_now?: number;
  /** What the month it would start in was given for itself, and keeps. */
  start_month_budget?: number;
  amount: string;
  include: boolean;
}

export default function MonthEnd({ params, navigate }: { params: URLSearchParams; navigate: Navigate }) {
  // Default to last month: that's the one that has finished.
  const [month, setMonth] = useMonthParam({
    tab: 'month-end',
    params,
    navigate,
    usual: shiftMonth(thisMonth(), -1),
    max: thisMonth(),
  });
  const { data, error, reload } = useApi<AllocationPlan>(() => api(`/months/${month}/suggestions`), [month]);
  // The month Budget was on, when it wasn't this one.
  const from = /^\d{4}-\d{2}$/.test(params.get('from') ?? '') ? params.get('from') : null;
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useError();

  // The month the suggestions on screen are for: another month's stay up while this one loads.
  const { edits, edit, clearEdits } = usePlanEdits(data?.summary.month ?? month);
  const rows: Row[] = (data?.suggestions ?? []).map((s) => ({
    ...s,
    include: true,
    amount: String(s.amount),
    ...edits[planEditKey(s)],
  }));
  const isEdited = rows.some((r) => planEditKey(r) in edits);

  const included = rows.filter((r) => r.include && Number(r.amount) > 0);
  const total = included.reduce((a, r) => a + Number(r.amount), 0);
  const leftover = Math.floor(data?.leftover ?? 0);
  const applied = data?.applied ?? [];
  // Rollover categories keep some of what was left over, or others still have it, so this is the rest.
  const held = Boolean(
    data && data.leftover >= 0 && (data.kept_in_rollover > 0 || data.owed.held_back > data.owed.paid_back),
  );
  const isCurrent = month >= thisMonth();
  // A plan made late raises budgets from this month on; the months before keep theirs.
  const next = shiftMonth(month, 1);
  const raisesFrom = next > thisMonth() ? next : thisMonth();

  const apply = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await api(`/months/${month}/apply`, {
        method: 'POST',
        body: {
          allocations: included.map(({ type, target_id, label, amount }) => ({
            type,
            target_id,
            label,
            amount: Number(amount),
          })),
        },
      });
      await reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await api(`/months/${month}/apply`, { method: 'DELETE' });
      await reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Header title="Month end" back={{ href: from ? `#/budget?month=${from}` : '#/budget', label: 'Budget' }} />
      <MonthPicker month={month} onChange={setMonth} max={thisMonth()} />
      <ErrorNote error={error} onRetry={reload} />
      {!data && !error && <LoadingRows label="Loading month end" />}
      {data && (
        <>
          <section className="card hero">
            <span className="label">
              {held ? 'Left to plan' : 'Left over'} in {monthLabel(month)}
            </span>
            <strong className={leftover < 0 ? 'neg' : 'pos'}>{fmt0(data.leftover)}</strong>
            <span className="muted">
              {fmt0(data.summary.income)} in, {fmt0(data.summary.spent)} spent
              {data.kept_in_rollover > 0 && `, ${fmt0(data.kept_in_rollover)} kept in rollover categories`}
              {data.summary.rolled_over < 0 &&
                `, ${fmt0(-data.summary.rolled_over)} rollover overspending comes out of next month`}
            </span>
            <OwedMonthNote owed={data.owed} explained={Boolean(data.shortfall)} />
            {isCurrent && <p className="note">This month isn't over yet, so these numbers will change.</p>}
          </section>
          <UncategorizedNote
            amount={data.summary.uncategorized_in}
            month={month}
            categories={data.summary.categories}
            navigate={navigate}
          />
          <ToCheckNote month={month} from={from} navigate={navigate} />
          {!isCurrent && (
            <button
              className="secondary report-link"
              onClick={() => navigate('report', { month, ...(from && { from }) })}
            >
              See the full {monthLabel(month)} report
            </button>
          )}

          {data.shortfall && (
            <section className="card">
              <h2>No leftover this month</h2>
              <p>{data.shortfall.message}</p>
              {/* Under 50 cents over would read "about $0". */}
              {Math.round(data.shortfall.amount) > 0 && (
                <p className="muted">
                  Next month, try trimming those categories by a total of about {fmt0(data.shortfall.amount)}.
                </p>
              )}
            </section>
          )}

          {applied.length > 0 ? (
            <section className="card">
              <div className="row-head">
                <h2>What you decided</h2>
                <button className="link" onClick={undo} disabled={busy}>
                  Undo
                </button>
              </div>
              <ul className="list">
                {applied.map((a) => (
                  <li key={a.id} className="alloc-row">
                    <span>{a.label}</span>
                    <strong>{fmt0(a.amount)}</strong>
                  </li>
                ))}
              </ul>
              <p className="muted small">
                Goals and sinking funds were credited, and raised budgets last until you change them. Remember to move
                the money (and make any extra debt payments) in your bank or Robinhood yourself.
              </p>
              <ErrorNote error={actionError} />
            </section>
          ) : rows.length > 0 ? (
            <section className="card">
              <div className="row-head">
                <h2>Suggestions</h2>
                {isEdited && !isCurrent && (
                  <button className="link" onClick={clearEdits} disabled={busy}>
                    Undo my changes
                  </button>
                )}
              </div>
              {isCurrent && (
                <p className="muted small">
                  You can change and use this plan once {monthLabel(month)} is over, on{' '}
                  {shortDate(`${shiftMonth(month, 1)}-01`)}.
                </p>
              )}
              <ul className="list">
                {rows.map((r, i) => (
                  <li key={`${r.type}-${r.target_id}-${i}`} className={r.include ? 'sugg' : 'sugg off'}>
                    <label className="sugg-toggle">
                      <input
                        type="checkbox"
                        checked={r.include}
                        disabled={isCurrent}
                        onChange={(e) => edit(planEditKey(r), { include: e.target.checked })}
                      />
                      <span className="sugg-label">{r.label}</span>
                    </label>
                    <div className="money-input small">
                      <span>$</span>
                      <input
                        inputMode="numeric"
                        value={r.amount}
                        disabled={isCurrent}
                        aria-label={`Amount for ${r.label}`}
                        // Typing an amount ticks the row, so the change is applied (clearing it doesn't).
                        onChange={(e) => {
                          const amount = keepAmountChars(e.target.value);
                          edit(planEditKey(r), amount ? { amount, include: true } : { amount });
                        }}
                      />
                    </div>
                    <p className="muted small">
                      <span className="tag">{TYPE_LABEL[r.type]}</span> {r.reason}
                      {r.type === 'debt' && (
                        <>
                          {' '}
                          <button className="as-link" onClick={() => navigate('insights', { view: 'debt' })}>
                            See the payoff plan
                          </button>
                        </>
                      )}
                    </p>
                    {r.budget_now !== undefined && Number(r.amount) > 0 && (
                      <p className="small">
                        New budget: {fmt0(r.budget_now + Number(r.amount))} a month from{' '}
                        {monthLabel(r.start_month_budget === undefined ? raisesFrom : shiftMonth(raisesFrom, 1))} on, up
                        from {fmt0(r.budget_now)}.
                        {r.start_month_budget !== undefined &&
                          ` ${monthLabel(raisesFrom)} keeps the ${fmt0(r.start_month_budget)} it has.`}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
              <div className="row-head total">
                <span>Total</span>
                <strong className={total > leftover ? 'neg' : ''}>
                  {fmt0(total)} of {fmt0(leftover)}
                </strong>
              </div>
              {total > leftover && (
                <p className="field-error">That's more than you have {held ? 'left to plan' : 'left over'}.</p>
              )}
              <ErrorNote error={actionError} />
              {!isCurrent && (
                <button
                  className="primary"
                  onClick={apply}
                  disabled={busy || included.length === 0 || total > leftover}
                >
                  {busy ? 'Saving…' : 'Use this plan'}
                </button>
              )}
            </section>
          ) : (
            !data.shortfall && (
              <Empty>
                No suggestions for this month. They show up once the month has money left over after what you spent,
                with ideas for where to put it.
              </Empty>
            )
          )}
        </>
      )}
    </>
  );
}
