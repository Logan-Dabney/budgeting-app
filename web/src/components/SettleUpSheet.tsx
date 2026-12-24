import { useContext, useState } from 'react';
import type { SharedBalance } from '../../../shared/types/shared-costs.ts';
import { settleUp } from '../api/shared.ts';
import { localToday } from '../utils/dates.ts';
import { fmt } from '../utils/format.ts';
import { PersonContext } from '../hooks/usePerson.ts';
import { PaybackAmount } from './PaybackAmount.tsx';
import { Sheet } from './Sheet.tsx';

/** Records that one of you paid the other: all of what is owed, unless you change it. */
export function SettleUpSheet({
  person,
  onClose,
  onFailed,
  onSaved,
}: {
  person: SharedBalance;
  onClose: () => void;
  /** It wasn't saved, maybe because what is owed has changed: time to load that again. */
  onFailed: () => void;
  /** What was noted, for the message and its Undo. */
  onSaved: (payment: { kind: 'payment'; id: number }, said: string) => void;
}) {
  const [paidOn, setPaidOn] = useState(localToday());
  const theyOwe = person.balance > 0;
  const myId = useContext(PersonContext)?.id;
  const fromId = theyOwe ? person.person_id : (myId ?? 0);
  return (
    <Sheet title="Settle up" onClose={onClose}>
      <PaybackAmount
        unsaved={false} // Done, untouched, only closes
        most={Math.abs(person.balance)}
        submitLabel={theyOwe ? `${person.name} paid me` : `I paid ${person.name}`}
        onSubmit={async (amount) => {
          // Who owes, as shown here: the server refuses it when that has turned round since.
          const { id } = await settleUp(person.person_id, { from_id: fromId, amount, paid_on: paidOn }).catch((err) => {
            onFailed();
            throw err;
          });
          onSaved(
            { kind: 'payment', id },
            theyOwe
              ? `Noted: ${person.name} paid you ${fmt(amount)}.`
              : `Noted: you paid ${person.name} ${fmt(amount)}.`,
          );
        }}
      >
        <p>
          {theyOwe ? `${person.name} owes you` : `You owe ${person.name}`} {fmt(Math.abs(person.balance))}.
        </p>
        <p className="muted small">This only notes that it was paid. The app moves no money.</p>
        <label htmlFor="settle-day">Day</label>
        <input
          id="settle-day"
          type="date"
          value={paidOn}
          max={localToday()}
          required
          onChange={(e) => setPaidOn(e.target.value)}
        />
      </PaybackAmount>
    </Sheet>
  );
}
