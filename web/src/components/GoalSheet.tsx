import { useState } from 'react';
import { Sheet } from './Sheet.tsx';
import { ErrorNote } from './ErrorNote.tsx';

// What a goal is saved with.
export interface GoalBody {
  name: string;
  target_amount: number | null;
  saved_amount: number;
  target_date: string | null;
}

export function GoalSheet({
  goal,
  onClose,
  onSave,
  onDelete,
  error = null,
}: {
  goal: {
    id?: number;
    name?: string;
    target_amount?: number | null;
    saved_amount?: number;
    target_date?: string | null;
    is_emergency_fund?: boolean | number;
  };
  onClose: () => void;
  onSave: (body: GoalBody) => Promise<void>;
  onDelete?: () => void;
  // A failed save or delete, shown in the sheet where you are.
  error?: Error | null;
}) {
  const [name, setName] = useState(goal.name || '');
  const [target, setTarget] = useState(goal.target_amount != null ? String(goal.target_amount) : '');
  const [saved, setSaved] = useState(String(goal.saved_amount || ''));
  const [date, setDate] = useState(goal.target_date || '');
  const [saving, setSaving] = useState(false);
  return (
    <Sheet title={goal.id ? (goal.name ?? '') : 'New goal'} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          setSaving(true);
          onSave({
            name,
            target_amount: target === '' ? null : Number(target),
            saved_amount: Number(saved) || 0,
            target_date: date || null,
          }).finally(() => setSaving(false));
        }}
      >
        {!goal.is_emergency_fund && (
          <>
            <label htmlFor="goal-name">Name</label>
            <input id="goal-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </>
        )}
        <label htmlFor="goal-target">Target</label>
        <div className="money-input">
          <span>$</span>
          <input
            id="goal-target"
            inputMode="decimal"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder={goal.is_emergency_fund ? 'Leave empty to use months of spending' : ''}
          />
        </div>
        <label htmlFor="goal-saved">Saved so far</label>
        <div className="money-input">
          <span>$</span>
          <input id="goal-saved" inputMode="decimal" value={saved} onChange={(e) => setSaved(e.target.value)} />
        </div>
        {!goal.is_emergency_fund && (
          <>
            <label htmlFor="goal-date">Target date (optional)</label>
            <input id="goal-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </>
        )}
        <ErrorNote error={error} />
        <button className="primary" disabled={saving}>
          Save
        </button>
        {onDelete && (
          <button type="button" className="secondary danger" onClick={onDelete}>
            Delete goal
          </button>
        )}
      </form>
    </Sheet>
  );
}
