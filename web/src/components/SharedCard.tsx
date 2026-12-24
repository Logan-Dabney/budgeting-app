import { useState } from 'react';
import type { SharedBalance, SharedEntry } from '../../../shared/types/shared-costs.ts';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { fmt } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { Section } from './Section.tsx';
import { SettleUpSheet } from './SettleUpSheet.tsx';
import { SharedEntries } from './SharedEntries.tsx';

// How many of the newest charges and payments the card shows.
const NEWEST = 3;

/** On Budget: what you and someone else who uses the app owe each other, with the newest charges behind it. */
export function SharedCard({
  person,
  navigate,
  onChanged,
}: {
  person: SharedBalance;
  navigate: Navigate;
  onChanged: () => void;
}) {
  const entries = useApi<SharedEntry[]>(() => api(`/shared/${person.person_id}`), [person.person_id]);
  const [settling, setSettling] = useState(false);
  const changed = () => {
    entries.reload();
    onChanged();
  };
  const { balance, name } = person;
  return (
    <Section
      id={`budget.shared.${person.person_id}`}
      title={balance > 0 ? `${name} owes you` : balance < 0 ? `You owe ${name}` : `You and ${name} are even`}
      summary={balance !== 0 && fmt(Math.abs(balance))}
    >
      <ErrorNote error={entries.error} onRetry={entries.reload} />
      {entries.data && (
        <SharedEntries
          person={person}
          entries={entries.data.slice(0, NEWEST)}
          navigate={navigate}
          onChanged={changed}
        />
      )}
      {balance !== 0 && (
        <button className="secondary" onClick={() => setSettling(true)}>
          Settle up
        </button>
      )}
      <button className="link" onClick={() => navigate('shared', { person: person.person_id })}>
        Everything you share with {name}
      </button>
      <p className="muted small">Your budget doesn’t change: it counts each charge once, whoever paid.</p>
      {settling && (
        <SettleUpSheet
          person={person}
          onClose={() => setSettling(false)}
          onSaved={() => {
            setSettling(false);
            changed();
          }}
        />
      )}
    </Section>
  );
}
