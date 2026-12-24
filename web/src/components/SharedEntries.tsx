import { useState } from 'react';
import type { SharedBalance, SharedEntry } from '../../../shared/types/shared-costs.ts';
import type { Navigate } from '../App.tsx';
import { removeEntry } from '../api/shared.ts';
import { shortDateWithYear } from '../utils/dates.ts';
import { fmt, signedMoney } from '../utils/format.ts';
import { useError } from '../hooks/useError.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { Sheet } from './Sheet.tsx';

/** The charges you share with someone and the payments between you. Tap one to see it or take it off. */
export function SharedEntries({
  person,
  entries,
  navigate,
  onChanged,
}: {
  person: SharedBalance;
  entries: SharedEntry[];
  navigate: Navigate;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState<SharedEntry | null>(null);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useError();
  const titleOf = (e: SharedEntry) =>
    e.name ?? (e.paid_by === person.person_id ? `${person.name} paid you` : `You paid ${person.name}`);
  const whoPaid = (e: SharedEntry) => {
    const who = e.paid_by === person.person_id ? person.name : 'You';
    if (e.charge_amount === null) return `${who} paid`;
    return e.charge_amount < 0 ? `${who} got ${fmt(-e.charge_amount)} back` : `${who} paid ${fmt(e.charge_amount)}`;
  };
  const remove = async (entry: SharedEntry) => {
    setRemoving(true);
    setError(null);
    try {
      await removeEntry(entry);
      setOpen(null);
      onChanged();
    } catch (err) {
      setError(err);
    }
    setRemoving(false);
  };
  return (
    <>
      <ul className="list tight">
        {entries.map((e) => (
          <li key={`${e.kind}${e.id}`}>
            <button
              className="txn"
              onClick={() => {
                setError(null);
                setOpen(e);
              }}
            >
              <div className="txn-main">
                <span className="txn-name">{titleOf(e)}</span>
                <span className="txn-meta muted">
                  {e.kind === 'cost' ? `${whoPaid(e)} · ` : ''}
                  {shortDateWithYear(e.date)}
                </span>
              </div>
              <span className="amount">{signedMoney(e.amount)}</span>
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <Sheet title={titleOf(open)} onClose={() => setOpen(null)}>
          <dl className="facts">
            {open.charge_amount !== null && (
              <div>
                <dt>The charge</dt>
                <dd>{whoPaid(open)}</dd>
              </div>
            )}
            <div>
              <dt>
                {open.kind === 'payment'
                  ? 'Amount'
                  : open.paid_by === person.person_id
                    ? 'Your part'
                    : `${person.name}’s part`}
              </dt>
              <dd>{fmt(Math.abs(open.amount))}</dd>
            </div>
            <div>
              <dt>Date</dt>
              <dd>{shortDateWithYear(open.date)}</dd>
            </div>
          </dl>
          <div className="form">
            {open.transaction_id ? (
              <button
                className="secondary"
                onClick={() => navigate('activity', { month: open.date.slice(0, 7), q: open.name ?? '' })}
              >
                See it in Activity
              </button>
            ) : (
              open.kind === 'cost' && (
                <p className="muted small">
                  This charge isn’t in the app any more, because its bank was unlinked. If you stop sharing it, it can’t
                  be shared again.
                </p>
              )
            )}
            <ErrorNote error={error} />
            <button className="secondary danger" disabled={removing} onClick={() => remove(open)}>
              {open.kind === 'payment' ? 'Remove this payment' : 'Stop sharing it'}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}
