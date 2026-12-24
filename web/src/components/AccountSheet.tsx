import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { saveAccountPeople } from '../api/accounts.ts';
import { useError } from '../hooks/useError.ts';
import { AccountPeopleFields, getAccountPeople, useHasPeopleFields } from './AccountPeopleFields.tsx';
import { ErrorNote } from './ErrorNote.tsx';
import { Sheet } from './Sheet.tsx';

/** An account with nothing to edit but whose it is and who sees it: its facts (children), and that when several people use the app. */
export function AccountSheet({
  account,
  children,
  onClose,
  onSaved,
}: {
  /** person_id left out: this isn't the place to change it. */
  account: {
    account_id: string;
    name: string;
    person_id?: number | null;
    added_by?: number | null;
    private_from?: string | null;
  };
  children: ReactNode;
  onClose: () => void;
  onSaved: () => void;
}) {
  const canChange = useHasPeopleFields(account) && account.person_id !== undefined;
  const [people, setPeople] = useState(getAccountPeople(account));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await saveAccountPeople(account.account_id, getAccountPeople(account), people);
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
      {canChange ? (
        <form className="form" onSubmit={save}>
          <AccountPeopleFields account={account} value={people} onChange={setPeople} />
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
