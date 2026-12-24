import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Person } from '../../../shared/types/people.ts';
import { api, ApiError } from '../api/client.ts';
import { MIN_PASSCODE_LENGTH } from '../constants.ts';
import { useError } from '../hooks/useError.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { Sheet } from './Sheet.tsx';

// People > Set passcode: for someone who forgot theirs or lost their phone, checked with the owner's own.
export function SetPasscodeSheet({
  person,
  onSet,
  onClose,
}: {
  person: Person;
  onSet: () => void;
  onClose: () => void;
}) {
  const [next, setNext] = useState('');
  const [passcode, setPasscode] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  const [done, setDone] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < MIN_PASSCODE_LENGTH)
      return setError(new Error(`The new passcode needs at least ${MIN_PASSCODE_LENGTH} characters.`));
    setSaving(true);
    setError(null);
    try {
      await api(`/people/${person.id}/passcode`, { method: 'POST', body: { new_passcode: next, passcode } });
      setDone(true);
      onSet();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? new Error("Your passcode didn't work.") : err);
    } finally {
      setSaving(false);
    }
  };

  if (done)
    return (
      // Its own key: a new sheet takes the focus, so VoiceOver says it worked.
      <Sheet key="done" title={`${person.name} has a new passcode`} onClose={onClose}>
        <p className="small">
          New passcode: <strong>{next}</strong>
        </p>
        <p className="small">
          Give it to {person.name} now: it isn’t shown again. {person.name} is signed out everywhere. After signing in,{' '}
          {person.name} can turn Face ID and notifications on again, and change the passcode in Settings &gt; Your
          passcode.
        </p>
      </Sheet>
    );

  return (
    <Sheet title={`New passcode for ${person.name}`} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <p className="small">
          For a forgotten passcode or a lost phone. It signs {person.name} out everywhere, turns off their Face ID and
          notifications, and tells them you did it. Nothing else changes.
        </p>
        <label htmlFor="new-passcode">New passcode</label>
        <input
          id="new-passcode"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby="new-passcode-hint"
          required
        />
        <p className="muted small" id="new-passcode-hint">
          At least {MIN_PASSCODE_LENGTH} characters, and not the same as yours.
        </p>
        <label htmlFor="own-passcode">Your own passcode, to confirm it’s you</label>
        <input
          id="own-passcode"
          type="password"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          autoComplete="current-password"
          required
        />
        <ErrorNote error={error} />
        <button className="primary" disabled={saving || !next || !passcode}>
          {saving ? 'Saving…' : 'Set passcode'}
        </button>
      </form>
    </Sheet>
  );
}
