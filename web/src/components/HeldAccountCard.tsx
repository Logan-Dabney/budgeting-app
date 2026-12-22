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
    if (choice && !window.confirm(`Carry on ${choice.name} with the new ${account.name}? This can’t be undone.`))
      return;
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
        It may be one that stopped updating. It stays out of your totals until you answer.
      </p>
      <ErrorNote error={error} />
      <div className="actions">
        {account.choices.map((c) => (
          <button key={c.account_id} className="secondary" onClick={() => answer(c)} disabled={saving}>
            Yes, it’s {c.name}
            {c.balance_current != null && ` (${fmt(isDebt(c) ? -c.balance_current : c.balance_current)})`}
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
