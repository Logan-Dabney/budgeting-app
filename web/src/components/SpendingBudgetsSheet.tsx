import { useState } from 'react';
import type { FormEvent } from 'react';
import { Sheet } from './Sheet.tsx';
import { ErrorNote } from './ErrorNote.tsx';
import { fmt0, isAmountText, keepAmountChars } from '../utils/format.ts';
import { useError } from '../hooks/useError.ts';
import type { BudgetAmount, SuggestedBudgets } from '../../../shared/types/budget.ts';

// A suggested budget as it's being edited.
type Row = { category_id: number; name: string; budget: number; amount: string; include: boolean };

// "Set budgets from spending": each category's average spending as its budget, each editable and
// tickable. Categories that already have a budget start unticked, so only the empty ones change
// unless you tick them. onSave saves the ticked ones for every month.
export function SpendingBudgetsSheet({
  suggested,
  onClose,
  onSave,
}: {
  suggested: SuggestedBudgets;
  onClose: () => void;
  onSave: (budgets: BudgetAmount[]) => Promise<void>;
}) {
  const [rows, setRows] = useState<Row[]>(() =>
    suggested.categories.map((c) => ({
      category_id: c.category_id,
      name: c.name,
      budget: c.budget,
      amount: String(c.suggested),
      include: c.budget === 0,
    })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useError();
  const update = (i: number, change: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const included = rows.filter((r) => r.include);
  // A ticked amount left empty or mistyped ('1.2.3') would save $0 for every month, so it can't be saved.
  const invalid = included.filter((r) => !isAmountText(r.amount));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onSave(included.map((r) => ({ category_id: r.category_id, amount: Number(r.amount) })));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const span = suggested.months === 1 ? 'last month' : `the last ${suggested.months} months`;
  return (
    <Sheet title="Budgets from spending" onClose={onClose}>
      {rows.length === 0 ? (
        <p className="muted">There isn't a full month of spending yet. Check back after this month ends.</p>
      ) : (
        <form className="form" onSubmit={save}>
          <p className="muted small">
            Your average spending over {span}, rounded up to $5. Ticked ones become the budget for this month and every
            month after. Earlier months keep theirs.
          </p>
          <ul className="list">
            {rows.map((r, i) => (
              <li key={r.category_id} className={r.include ? 'sugg' : 'sugg off'}>
                <label className="sugg-toggle">
                  <input
                    type="checkbox"
                    checked={r.include}
                    onChange={(e) => update(i, { include: e.target.checked })}
                  />
                  <span className="sugg-label">{r.name}</span>
                </label>
                <div className="money-input small">
                  <span>$</span>
                  <input
                    inputMode="decimal"
                    value={r.amount}
                    aria-label={`Budget for ${r.name}`}
                    // Typing an amount ticks the row, so the change is saved (clearing it doesn't).
                    onChange={(e) => {
                      const amount = keepAmountChars(e.target.value);
                      update(i, amount ? { amount, include: true } : { amount });
                    }}
                  />
                </div>
                {r.budget > 0 && <p className="muted small">Budget now {fmt0(r.budget)}</p>}
              </li>
            ))}
          </ul>
          {invalid.length > 0 && (
            <p className="field-error">Enter an amount for {invalid.map((r) => r.name).join(', ')}.</p>
          )}
          <ErrorNote error={error} />
          <button className="primary" disabled={busy || included.length === 0 || invalid.length > 0}>
            {included.length === 1 ? 'Set 1 budget' : `Set ${included.length} budgets`}
          </button>
        </form>
      )}
    </Sheet>
  );
}
