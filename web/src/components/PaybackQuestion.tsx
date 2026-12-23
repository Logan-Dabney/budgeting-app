import { useId, useState } from 'react';
import type { PaybackMatch } from '../../../shared/types/owed.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { shortDateWithYear } from '../utils/dates.ts';
import { fmt, toCents } from '../utils/format.ts';
import { useError } from '../hooks/useError.ts';

// "Is this Sam's $90?": money that came in and may be what someone owes you. Yes links it, and nothing is
// linked without it.
export function PaybackQuestion({
  match: m,
  onYes,
  onNo,
}: {
  match: PaybackMatch;
  onYes: () => Promise<void>;
  onNo: () => void;
}) {
  const id = useId();
  const stillOwed = (toCents(m.remaining) - toCents(m.amount)) / 100;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  return (
    <div className="flags payback-question" role="group" aria-labelledby={id}>
      <p id={id}>
        <strong>
          {m.same_amount
            ? `Is this ${m.owed_by}'s ${fmt(m.remaining)}?`
            : `Is this ${fmt(m.unused)} from ${m.owed_by}?`}
        </strong>
      </p>
      <p className="muted small">
        {m.payment_name}, {fmt(m.payment_amount)} on {shortDateWithYear(m.payment_date)} · {m.account_name}
        {m.payment_amount > m.unused && `. ${fmt(m.unused)} of it isn't linked yet.`}
      </p>
      <p className="muted small">
        {m.owed_by} owes you {fmt(m.remaining)} for {m.charge_name} on {shortDateWithYear(m.charge_date)}.
        {m.unused > m.amount && ` ${fmt(m.amount)} of the payment goes to it.`}
        {stillOwed > 0 && ` ${fmt(stillOwed)} would still be owed.`}
      </p>
      <ErrorNote error={error} />
      <div className="payback-answers">
        <button
          type="button"
          className="primary"
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            setError(null);
            try {
              await onYes();
            } catch (err) {
              setError(err);
            }
            setSaving(false);
          }}
        >
          {saving ? 'Linking…' : 'Yes, link it'}
        </button>
        <button type="button" className="secondary" disabled={saving} onClick={onNo}>
          No
        </button>
      </div>
    </div>
  );
}
