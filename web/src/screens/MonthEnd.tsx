import { useEffect, useState } from 'react';
import type { MonthToCheck } from '../../../shared/types/transactions.ts';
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
  suggestions: { type: string; target_id: number | string | null; label: string; amount: number; reason: string }[];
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
  amount: string;
  include: boolean;
}

export default function MonthEnd({ params, navigate }: { params: URLSearchParams; navigate: Navigate }) {
  // Default to last month: that's the one that has finished.
  const asked = params?.get('month') ?? '';
  const [month, setMonth] = useState(
    /^\d{4}-\d{2}$/.test(asked) && asked <= thisMonth() ? asked : shiftMonth(thisMonth(), -1),
  );
  const { data, error, reload } = useApi<AllocationPlan>(() => api(`/months/${month}/suggestions`), [month]);
  // Only an extra line, so it says nothing when it can't load.
  const toCheck = useApi<MonthToCheck[]>(() => api('/transactions/to-check'), []);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useError();

  useEffect(() => {
    setRows((data?.suggestions ?? []).map((s) => ({ ...s, include: true, amount: String(s.amount) })));
  }, [data]);

  const included = rows.filter((r) => r.include && Number(r.amount) > 0);
  const total = included.reduce((a, r) => a + Number(r.amount), 0);
  const leftover = Math.floor(data?.leftover ?? 0);
  const applied = data?.applied ?? [];
  // Rollover categories keep some of what was left over, or others still have it, so this is the rest.
  const held = Boolean(
    data && data.leftover >= 0 && (data.kept_in_rollover > 0 || data.owed.held_back > data.owed.paid_back),
  );
  const isCurrent = month >= thisMonth();

  const update = (i: number, changes: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...changes } : r)));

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
      <Header title="Month end" />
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
          <ToCheckNote month={month} months={toCheck.data} navigate={navigate} />
          {!isCurrent && (
            <button className="secondary report-link" onClick={() => navigate('report', { month })}>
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
                Goals and sinking funds were credited and any raised budgets apply to {monthLabel(shiftMonth(month, 1))}
                . Remember to move the money (and make any extra debt payments) in your bank or Robinhood yourself.
              </p>
              <ErrorNote error={actionError} />
            </section>
          ) : rows.length > 0 ? (
            <section className="card">
              <h2>Suggestions</h2>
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
                        onChange={(e) => update(i, { include: e.target.checked })}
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
                          update(i, amount ? { amount, include: true } : { amount });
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
