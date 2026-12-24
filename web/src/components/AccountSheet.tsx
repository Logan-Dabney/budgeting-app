import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { saveAccountPerson } from '../api/accounts.ts';
import { useError } from '../hooks/useError.ts';
import { useWhose } from '../hooks/useWhose.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { Sheet } from './Sheet.tsx';
import { WhosePicker } from './WhosePicker.tsx';

/** An account with nothing to edit but whose it is: its facts (children), and that when several people use the app. */
export function AccountSheet({
  account,
  children,
  onClose,
  onSaved,
}: {
  /** person_id left out: this isn't the place to change it. */
  account: { account_id: string; name: string; person_id?: number | null };
  children: ReactNode;
  onClose: () => void;
  onSaved: () => void;
}) {
  const canSayWhose = useWhose().length > 0 && account.person_id !== undefined;
  const [personId, setPersonId] = useState(account.person_id ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await saveAccountPerson(account.account_id, personId);
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet title={account.name} onClose={onClose}>
      {children}
      {canSayWhose ? (
        <form className="form" onSubmit={save}>
          <WhosePicker personId={personId} onChange={setPersonId} />
          <ErrorNote error={error} />
          <button className="primary" disabled={saving}>
            Save
          </button>
        </form>
      ) : (
        <button className="secondary" onClick={onClose}>
          Done
        </button>
      )}
    </Sheet>
  );
}
