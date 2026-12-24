import { useState } from 'react';
import type { SharedBalance, SharedEntry } from '../../../shared/types/shared-costs.ts';
import type { Navigate } from '../App.tsx';
import { removeEntry, settleUp } from '../api/shared.ts';
import { restoreTransactions } from '../api/transactions.ts';
import { shortDateWithYear } from '../utils/dates.ts';
import { fmt, signedMoney } from '../utils/format.ts';
import { useError } from '../hooks/useError.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { Sheet } from './Sheet.tsx';
import type { SayDone } from './UndoToast.tsx';

/** The charges you share with someone and the payments between you. Tap one to see it or take it off. */
export function SharedEntries({
  person,
  entries,
  navigate,
  onChanged,
  say,
}: {
  person: SharedBalance;
  entries: SharedEntry[];
  navigate: Navigate;
  onChanged: () => void;
  say: SayDone;
}) {
  const [open, setOpen] = useState<SharedEntry | null>(null);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useError();
  const byThem = (e: SharedEntry) => e.paid_by === person.person_id;
  const titleOf = (e: SharedEntry) => e.name ?? 'Payment';
  const whoPaid = (e: SharedEntry) => {
    const who = byThem(e) ? person.name : 'You';
    if (e.kind === 'payment') return byThem(e) ? `${who} paid you` : `You paid ${person.name}`;
    if (e.charge_amount === null) return `${who} paid`;
    return e.charge_amount < 0 ? `${who} got ${fmt(-e.charge_amount)} back` : `${who} paid ${fmt(e.charge_amount)}`;
  };
  const remove = async (entry: SharedEntry) => {
    const gone = entry.kind === 'cost' && !entry.transaction_id;
    if (
      gone &&
      !window.confirm(`Stop sharing “${titleOf(entry)}”? It isn’t in the app any more, so this can’t be undone.`)
    )
      return;
    setRemoving(true);
    setError(null);
    try {
      const { before } = await removeEntry(entry);
      setOpen(null);
      onChanged();
      if (entry.kind === 'payment')
        say('Payment removed.', () =>
          settleUp(person.person_id, {
            from_id: entry.paid_by,
            amount: Math.abs(entry.amount),
            paid_on: entry.date,
          }),
        );
      else say('Not shared any more.', before ? () => restoreTransactions([before]) : undefined);
    } catch (err) {
      setError(err);
    }
    setRemoving(false);
  };
  return (
    <>
      {entries.length > 0 && <p className="muted small">+ is in your favor, − is in {person.name}’s.</p>}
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
                  {whoPaid(e)} · {shortDateWithYear(e.date)}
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
            <div>
              <dt>{open.kind === 'payment' ? 'Payment' : 'The charge'}</dt>
              <dd>{whoPaid(open)}</dd>
            </div>
            <div>
              <dt>{open.kind === 'payment' ? 'Amount' : byThem(open) ? 'Your part' : `${person.name}’s part`}</dt>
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
                  This charge isn’t in the app any more, because its account was removed. If you stop sharing it, it
                  can’t be shared again.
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
