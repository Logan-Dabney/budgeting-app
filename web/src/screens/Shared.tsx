import { useState } from 'react';
import type { SharedBalance, SharedEntry } from '../../../shared/types/shared-costs.ts';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { removeEntry, saveUsualSplit } from '../api/shared.ts';
import { Empty } from '../components/Empty.tsx';
import { ErrorNote } from '../components/ErrorNote.tsx';
import { Header } from '../components/Header.tsx';
import { LoadingRows } from '../components/LoadingRows.tsx';
import { SettleUpSheet } from '../components/SettleUpSheet.tsx';
import { SharedEntries } from '../components/SharedEntries.tsx';
import { Sheet } from '../components/Sheet.tsx';
import { useUndoToast } from '../components/UndoToast.tsx';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';
import { useSharedBalances } from '../hooks/useSharedBalances.ts';
import { fmt } from '../utils/format.ts';

const BACK = { href: '#/budget', label: 'Budget' };
// The rest of a long list shows when you ask for it.
const FIRST_ENTRIES = 50;

// Everything between you and someone else who uses the app: what is owed, every charge and payment behind
// it, settling up and your usual split. params: person=<their id>.
export default function Shared({ params, navigate }: { params: URLSearchParams; navigate: Navigate }) {
  const balances = useSharedBalances();
  const id = Number(params.get('person'));
  const person = balances.data?.find((b) => b.person_id === id);
  if (person) return <SharedWith person={person} navigate={navigate} onChanged={balances.reload} />;
  return (
    <>
      <Header title="Shared" back={BACK} />
      <ErrorNote error={balances.error} onRetry={balances.reload} />
      {balances.loading ? (
        <LoadingRows label="Loading what you share" rows={4} />
      ) : (
        !balances.error && <Empty>They don’t use the app any more.</Empty>
      )}
    </>
  );
}

function SharedWith({
  person,
  navigate,
  onChanged,
}: {
  person: SharedBalance;
  navigate: Navigate;
  onChanged: () => void;
}) {
  const { person_id: id, name, balance, their_percent: theirs } = person;
  const entries = useApi<SharedEntry[]>(() => api(`/shared/${id}`), [person]);
  const { toast, say } = useUndoToast(onChanged);
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<'settle' | 'split' | null>(null);
  const changed = () => {
    setOpen(null);
    onChanged();
  };
  const list = entries.data ?? [];
  return (
    <>
      <Header title={`You and ${name}`} back={BACK} />
      <section className="card">
        <div className="shared-balance">
          <span className="muted">
            {balance > 0 ? `${name} owes you` : balance < 0 ? `You owe ${name}` : 'You’re even'}
          </span>
          <strong>{fmt(Math.abs(balance))}</strong>
        </div>
        {balance !== 0 && (
          <button className="primary" onClick={() => setOpen('settle')}>
            Settle up
          </button>
        )}
      </section>
      <section className="card">
        <div className="row-head">
          <h2>Usual split</h2>
          <button className="link" onClick={() => setOpen('split')}>
            Change
          </button>
        </div>
        <p>{theirs === 50 ? 'Half each' : `You ${100 - theirs}%, ${name} ${theirs}%`}</p>
      </section>
      <section className="card">
        <h2>Charges and payments</h2>
        <ErrorNote error={entries.error} onRetry={entries.reload} />
        {!entries.data && entries.loading && <LoadingRows label="Loading what you share" rows={4} />}
        {entries.data && !list.length && (
          <Empty>
            Nothing yet. Open a charge in Activity that one of you paid from their own account, and pick {name}’s part.
          </Empty>
        )}
        <SharedEntries
          person={person}
          entries={showAll ? list : list.slice(0, FIRST_ENTRIES)}
          navigate={navigate}
          onChanged={onChanged}
          say={say}
        />
        {!showAll && list.length > FIRST_ENTRIES && (
          <button className="link" onClick={() => setShowAll(true)}>
            Show all {list.length}
          </button>
        )}
      </section>
      {open === 'settle' && (
        <SettleUpSheet
          person={person}
          onClose={() => setOpen(null)}
          onFailed={onChanged}
          onSaved={(payment, said) => {
            say(said, () => removeEntry(payment));
            changed();
          }}
        />
      )}
      {open === 'split' && <UsualSplitSheet person={person} onClose={() => setOpen(null)} onSaved={changed} />}
      {toast}
    </>
  );
}

function UsualSplitSheet({
  person,
  onClose,
  onSaved,
}: {
  person: SharedBalance;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [text, setText] = useState(String(person.their_percent));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  const percent = Number(text);
  const valid = percent >= 1 && percent <= 99;
  return (
    <Sheet title="Usual split" onClose={onClose}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          setSaving(true);
          setError(null);
          try {
            await saveUsualSplit(person.person_id, percent);
            onSaved();
          } catch (err) {
            setError(err);
            setSaving(false);
          }
        }}
      >
        <label htmlFor="split-percent">{person.name}’s part, in percent</label>
        <input
          id="split-percent"
          inputMode="numeric"
          maxLength={2}
          value={text}
          onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
        />
        {valid ? (
          <p className="muted small">
            Yours is {100 - percent}%. It’s the choice next to No and All when you share a charge, whoever paid. What
            you shared before stays as it is.
          </p>
        ) : (
          <p className="field-error">Enter a whole number from 1 to 99.</p>
        )}
        <ErrorNote error={error} />
        <button className="primary" disabled={!valid || saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </form>
    </Sheet>
  );
}
