import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Person } from '../../../shared/types/people.ts';
import { api, ApiError } from '../api/client.ts';
import { faceIdKeyOnThisDevice } from '../api/faceid.ts';
import { MIN_PASSCODE_LENGTH } from '../constants.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import { useOtherPhones } from '../hooks/useOtherPhones.ts';
import type { PasskeyRow } from '../types/passkeys.ts';
import { shortDateFromTimestamp } from '../utils/dates.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { OtherPhones } from './OtherPhones.tsx';
import { Sheet } from './Sheet.tsx';

// People > Add someone: their name and starting passcode, checked with the owner's own passcode.
export function AddPersonSheet({
  askOwnerName,
  first,
  onAdded,
  onClose,
}: {
  /** The owner hasn't said what they're called yet. */
  askOwnerName: boolean;
  /** Nobody else has a sign-in yet, so a second person may have been using the owner's. */
  first: boolean;
  onAdded: () => void;
  onClose: () => void;
}) {
  const [ownerName, setOwnerName] = useState('');
  const [name, setName] = useState('');
  const [starting, setStarting] = useState('');
  const [passcode, setPasscode] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  const [added, setAdded] = useState<{ name: string; first: boolean } | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (starting.length < MIN_PASSCODE_LENGTH)
      return setError(new Error(`The starting passcode needs at least ${MIN_PASSCODE_LENGTH} characters.`));
    setSaving(true);
    setError(null);
    try {
      const person: Person = await api('/people', {
        method: 'POST',
        body: { name, starting_passcode: starting, passcode, ...(askOwnerName ? { owner_name: ownerName } : {}) },
      });
      setAdded({ name: person.name, first });
      onAdded();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? new Error("Your passcode didn't work.") : err);
    } finally {
      setSaving(false);
    }
  };

  if (added)
    return (
      <Sheet key="added" title={`${added.name} is added`} onClose={onClose}>
        <p className="small">
          Name: <strong>{added.name}</strong>
          <br />
          Starting passcode: <strong>{starting}</strong>
        </p>
        <p className="small">
          Give {added.name} both now: the passcode isn’t shown again. {added.name} opens the app at the same address as
          you, and can change the passcode in Settings &gt; Your passcode.
        </p>
        {added.first && <SharedPasscodeCheck />}
      </Sheet>
    );

  return (
    <Sheet title="Add someone" onClose={onClose}>
      <form className="form" onSubmit={save}>
        {askOwnerName && (
          <>
            <label htmlFor="person-owner-name">Your name</label>
            <input
              id="person-owner-name"
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              autoComplete="given-name"
              required
            />
            <p className="muted small">With two people, signing in with a passcode asks for a name too.</p>
          </>
        )}
        <label htmlFor="person-name">Their name</label>
        <input
          id="person-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
          autoCapitalize="words"
          required
        />
        <label htmlFor="person-starting">A starting passcode for them</label>
        <input
          id="person-starting"
          value={starting}
          onChange={(e) => setStarting(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby="person-starting-hint"
          required
        />
        <p className="muted small" id="person-starting-hint">
          At least {MIN_PASSCODE_LENGTH} characters, and not the same as yours.
        </p>
        <label htmlFor="person-passcode">Your own passcode, to confirm it’s you</label>
        <input
          id="person-passcode"
          type="password"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          autoComplete="current-password"
          required
        />
        <ErrorNote error={error} />
        <button className="primary" disabled={saving || !name.trim() || !starting || !passcode}>
          {saving ? 'Adding…' : 'Add'}
        </button>
      </form>
    </Sheet>
  );
}

// After the first person is added. If they (or anyone) used the owner's passcode before, their
// phone still counts as the owner's.
function SharedPasscodeCheck() {
  const phones = useOtherPhones();
  const keys = useApi<PasskeyRow[]>(() => api('/passkeys'), []);
  const [error, setError] = useError();
  const others = keys.data?.filter((k) => k.id !== faceIdKeyOnThisDevice()) ?? [];

  const remove = async (key: PasskeyRow) => {
    if (
      !window.confirm(`Remove the Face ID key for ${key.name}? That device will need the passcode to unlock the app.`)
    )
      return;
    setError(null);
    try {
      await api(`/passkeys/${encodeURIComponent(key.id)}`, { method: 'DELETE' });
      await keys.reload();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <>
      <h3>Has anyone else used your passcode?</h3>
      <p className="small">
        Then their phone still opens the app as you, with everything only you should reach. To end that:
      </p>
      <h3 className="sub">1. Remove devices that aren’t yours</h3>
      {keys.data && (
        <p className="small">
          {others.length
            ? 'These can open the app as you with Face ID. This phone isn’t listed. If you remove one of your own by mistake, turn Face ID on there again.'
            : 'No other device has Face ID set up as you.'}
        </p>
      )}
      <ErrorNote error={keys.error} onRetry={keys.reload} />
      {others.length > 0 && (
        <ul className="list tight">
          {others.map((k) => (
            <li key={k.id}>
              <div className="acct">
                <div>
                  <span>{k.name}</span>
                  <span className="muted small">
                    Added {shortDateFromTimestamp(k.created_at)}
                    {k.last_used_at ? `, last used ${shortDateFromTimestamp(k.last_used_at)}` : ''}
                  </span>
                </div>
                <button className="link danger" onClick={() => remove(k)}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ErrorNote error={error} />
      <OtherPhones {...phones} />
      <h3 className="sub">2. Change your passcode</h3>
      <p className="small">
        Change <code>APP_PASSCODE</code> in the server’s <code>.env</code> file and restart the server. That signs out
        every phone that used it, yours too. Then look at Settings &gt; Face ID once more, in case a device was added
        again meanwhile.
      </p>
      <p className="muted small">
        You can do this later too: devices are in Settings &gt; Face ID, and other phones in Settings &gt; Alerts.
      </p>
    </>
  );
}
