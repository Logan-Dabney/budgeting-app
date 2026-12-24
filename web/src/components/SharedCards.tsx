import { useState } from 'react';
import type { SharedBalance, SharedEntry } from '../../../shared/types/shared-costs.ts';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { removeEntry } from '../api/shared.ts';
import { fmt } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { Section } from './Section.tsx';
import { SettleUpSheet } from './SettleUpSheet.tsx';
import { SharedEntries } from './SharedEntries.tsx';
import { useUndoToast } from './UndoToast.tsx';
import type { SayDone } from './UndoToast.tsx';

// How many of the newest charges and payments a card shows.
const NEWEST = 3;

/** On Budget: a card for everyone else who uses the app and shared something with you. */
export function SharedCards({
  people,
  navigate,
  onChanged,
}: {
  people: SharedBalance[];
  navigate: Navigate;
  onChanged: () => void;
}) {
  // Here, not in the card: the card goes when the last thing you shared does.
  const { toast, say } = useUndoToast(onChanged);
  return (
    <>
      {people
        .filter((p) => p.used)
        .map((p) => (
          <SharedCard key={p.person_id} person={p} navigate={navigate} onChanged={onChanged} say={say} />
        ))}
      {toast}
    </>
  );
}

// What you and one of them owe each other, with the newest charges behind it.
function SharedCard({
  person,
  navigate,
  onChanged,
  say,
}: {
  person: SharedBalance;
  navigate: Navigate;
  onChanged: () => void;
  say: SayDone;
}) {
  // Again whenever the balance is: the two belong together.
  const entries = useApi<SharedEntry[]>(() => api(`/shared/${person.person_id}`), [person]);
  const [settling, setSettling] = useState(false);
  const { balance, name } = person;
  const list = entries.data ?? [];
  return (
    <Section
      id={`budget.shared.${person.person_id}`}
      title={balance > 0 ? `${name} owes you` : balance < 0 ? `You owe ${name}` : `You and ${name} are even`}
      summary={balance !== 0 && fmt(Math.abs(balance))}
    >
      <ErrorNote error={entries.error} onRetry={entries.reload} />
      <SharedEntries
        person={person}
        entries={list.slice(0, NEWEST)}
        navigate={navigate}
        onChanged={onChanged}
        say={say}
      />
      {balance !== 0 && (
        <button className="secondary" onClick={() => setSettling(true)}>
          Settle up
        </button>
      )}
      <button className="link" onClick={() => navigate('shared', { person: person.person_id })}>
        {list.length > NEWEST ? `See all ${list.length}` : `Everything you share with ${name}`}
      </button>
      <p className="muted small">Your budget doesn’t change: it counts each charge once, whoever paid.</p>
      {settling && (
        <SettleUpSheet
          person={person}
          onClose={() => setSettling(false)}
          onFailed={onChanged}
          onSaved={(payment, said) => {
            setSettling(false);
            say(said, () => removeEntry(payment));
            onChanged();
          }}
        />
      )}
    </Section>
  );
}
