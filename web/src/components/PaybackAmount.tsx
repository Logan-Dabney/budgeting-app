import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { ErrorNote } from './ErrorNote.tsx';
import { centsToText, fmt, keepAmountChars, toCents } from '../utils/format.ts';
import { useError } from '../hooks/useError.ts';

// How much of a payment goes toward what someone owes you: all that fits, unless you change it.
export function PaybackAmount({
  most,
  children,
  submitLabel,
  onSubmit,
  onCancel,
  unsaved = true,
}: {
  most: number;
  /** What is being linked, above the amount, and any other field. */
  children: ReactNode;
  submitLabel: string;
  onSubmit: (amount: number) => Promise<void>;
  /** Left out where the sheet has its own way back. */
  onCancel?: () => void;
  /** Whether Done saves it as it opens: what you picked before fills it in. */
  unsaved?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(centsToText(toCents(most)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  const cents = toCents(text);
  const problem = !(cents > 0) ? 'Enter an amount.' : cents > toCents(most) ? `At most ${fmt(most)}.` : null;
  return (
    <form
      className="form"
      data-unsaved={unsaved || undefined}
      onSubmit={async (e) => {
        e.preventDefault();
        if (problem) return;
        setSaving(true);
        setError(null);
        try {
          await onSubmit(cents / 100);
        } catch (err) {
          setError(err);
          setSaving(false);
        }
      }}
    >
      {children}
      <label htmlFor={id}>Amount</label>
      <div className="money-input">
        <span aria-hidden="true">$</span>
        <input id={id} inputMode="decimal" value={text} onChange={(e) => setText(keepAmountChars(e.target.value))} />
      </div>
      {problem && <p className="field-error">{problem}</p>}
      <ErrorNote error={error} />
      <button className="primary" disabled={problem !== null || saving}>
        {saving ? 'Saving…' : submitLabel}
      </button>
      {onCancel && (
        <button type="button" className="link" onClick={onCancel}>
          Back
        </button>
      )}
    </form>
  );
}
