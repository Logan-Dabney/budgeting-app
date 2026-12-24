import { useContext, useState } from 'react';
import type { Person } from '../../../shared/types/people.ts';
import { api } from '../api/client.ts';
import { DEFAULT_OWNER_NAME } from '../constants.ts';
import { PersonContext } from '../hooks/usePerson.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import { shortDateFromTimestamp } from '../utils/dates.ts';
import { SetPasscodeSheet } from '../components/SetPasscodeSheet.tsx';
import { AddPersonSheet } from '../components/AddPersonSheet.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { Header } from '../components/Header.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';

const BACK = { href: '#/settings', label: 'Settings' };

// Settings > People, for the owner: who may use the app, adding someone and removing them.
// onChanged: who uses the app changed, so what the app knows about that is out of date.
export default function People({ onChanged }: { onChanged?: () => void }) {
  const person = useContext(PersonContext);
  if (person?.role === 'owner') return <OwnerPeople onChanged={onChanged} />;
  return (
    <>
      <Header title="People" back={BACK} />
      {person && <p className="note">Only the person who runs this app can see or change this.</p>}
    </>
  );
}

function OwnerPeople({ onChanged }: { onChanged?: () => void }) {
  const people = useApi<Person[]>(() => api('/people'), []);
  const [settingFor, setSettingFor] = useState<Person | null>(null);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useError();
  const owner = people.data?.find((p) => p.role === 'owner');
  const members = people.data?.filter((p) => p.role === 'member') ?? [];

  const remove = async (person: Person) => {
    if (
      !window.confirm(
        `Remove ${person.name}? They’re signed out everywhere at once, and their Face ID and notifications stop working. Any account only they see is deleted for good, with every transaction only they see. Accounts, budgets and everything they changed stay, and accounts marked as theirs become everyone’s. What you and they owe each other is forgotten.`,
      )
    )
      return;
    setMessage('');
    setError(null);
    try {
      await api(`/people/${person.id}`, { method: 'DELETE' });
      setMessage(`${person.name} is removed.`);
      onChanged?.();
      await people.reload();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <>
      <Header title="People" back={BACK} />
      <p className="muted small">
        Everyone you add signs in with their own name and passcode, and sees and changes the same accounts and budget as
        you. The app shows an account someone keeps private only to them. Only you can reach keys, backups and this
        list, or delete an account’s history.
      </p>
      <ErrorNote error={people.error} onRetry={people.reload} />
      {!people.data && !people.error && <LoadingRows label="Loading people" rows={2} />}
      {people.data && (
        <section className="card">
          <ul className="list tight">
            {people.data?.map((p) => (
              <li key={p.id}>
                <div className="acct">
                  <div>
                    <span>
                      {p.role === 'member' ? p.name : p.name === DEFAULT_OWNER_NAME ? 'You' : `${p.name} (you)`}
                    </span>
                    <span className="muted small">
                      {p.role === 'owner' ? 'Runs the app' : `Added ${shortDateFromTimestamp(p.created_at)}`}
                    </span>
                  </div>
                  {p.role === 'member' && (
                    <span className="row-actions">
                      <button
                        className="link"
                        onClick={() => {
                          setMessage('');
                          setError(null);
                          setSettingFor(p);
                        }}
                        aria-label={`Set passcode for ${p.name}`}
                      >
                        Set passcode
                      </button>
                      <button className="link danger" onClick={() => remove(p)} aria-label={`Remove ${p.name}`}>
                        Remove
                      </button>
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {members.length > 0 && (
        <p className="muted small">
          Someone lost their phone or forgot their passcode? Set a new passcode for them: it signs them out everywhere
          and turns off their Face ID and notifications.
        </p>
      )}
      {message && (
        <p className="note" role="status">
          {message}
        </p>
      )}
      <ErrorNote error={error} />
      {owner && (
        <button
          className="secondary"
          onClick={() => {
            setMessage('');
            setError(null);
            setAdding(true);
          }}
        >
          Add someone
        </button>
      )}
      {settingFor && (
        <SetPasscodeSheet
          person={settingFor}
          onSet={() => setMessage(`${settingFor.name} has a new passcode.`)}
          onClose={() => setSettingFor(null)}
        />
      )}
      {adding && owner && (
        <AddPersonSheet
          askOwnerName={owner.name === DEFAULT_OWNER_NAME}
          first={!members.length}
          onAdded={() => {
            onChanged?.();
            people.reload();
          }}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}
