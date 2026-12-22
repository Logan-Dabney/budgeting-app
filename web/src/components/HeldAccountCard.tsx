import { useState } from 'react';
import { api } from '../api/client.ts';
import type { HeldAccount } from '../../../shared/types/simplefin.ts';
import { useError } from '../hooks/useError.ts';
import { fmt, isDebt } from '../utils/format.ts';
import { ErrorNote } from './ErrorNote.tsx';

/**
 * An account SimpleFIN sends that may be one it stopped sending: after a bank is linked again there,
 * its accounts can come back as new ones. Nothing of it counts until the owner answers.
 */
export function HeldAccountCard({
  account,
  onAnswered,
}: {
  account: HeldAccount;
  /** message: how it went. */
  onAnswered: (message: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();

  const answer = async (choice: { account_id: string; name: string } | null) => {
    const question = choice
      ? `Join these accounts? ${choice.name} keeps its history and gets new balances and transactions from the ${account.name} SimpleFIN sends now. This can’t be undone.`
      : `Keep ${account.name} as a separate account? Both balances will count in your totals. This can’t be undone.`;
    if (!window.confirm(question)) return;
    setSaving(true);
    setError(null);
    try {
      const sync = await api(`/simplefin/held/${encodeURIComponent(account.held_id)}`, {
        method: 'POST',
        body: { account_id: choice?.account_id ?? null },
      });
      const done = choice ? `${choice.name} carries on.` : `${account.name} is another account.`;
      // Counts come back only when SimpleFIN's answer was saved.
      onAnswered(sync.added == null ? `${done} Its balance and transactions come with the next sync.` : done);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  };

  return (
    <section className="card held-account">
      <h2>Is this an account you already have?</h2>
      <p>
        {account.institution_name} now sends <strong>{account.name}</strong>, with a balance of {fmt(account.balance)}.
        It may be one you had before. It stays out of your totals until you answer.
      </p>
      <ErrorNote error={error} />
      <div className="actions">
        {account.choices.map((c) => (
          <button key={c.account_id} className="secondary" onClick={() => answer(c)} disabled={saving}>
            Yes, it’s {c.name}
            {c.balance_current != null && (
              <>
                {' '}
                <span className="nowrap">({fmt(isDebt(c) ? -c.balance_current : c.balance_current)})</span>
              </>
            )}
          </button>
        ))}
        <button className="secondary" onClick={() => answer(null)} disabled={saving}>
          No, it’s another account
        </button>
      </div>
      <p className="muted small">
        Yes keeps the old account’s transactions, notes and budgets, and carries on from there.
      </p>
    </section>
  );
}
