import { useState } from 'react';
import type { SharedBalance } from '../../../shared/types/shared-costs.ts';
import { settleUp } from '../api/shared.ts';
import { localToday } from '../utils/dates.ts';
import { fmt } from '../utils/format.ts';
import { PaybackAmount } from './PaybackAmount.tsx';
import { Sheet } from './Sheet.tsx';

/** Records that one of you paid the other: all of what is owed, unless you change it. */
export function SettleUpSheet({
  person,
  onClose,
  onSaved,
}: {
  person: SharedBalance;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [paidOn, setPaidOn] = useState(localToday());
  const theyOwe = person.balance > 0;
  return (
    <Sheet title="Settle up" onClose={onClose} closeLabel="Cancel">
      <PaybackAmount
        most={Math.abs(person.balance)}
        submitLabel={theyOwe ? `${person.name} paid me` : `I paid ${person.name}`}
        onSubmit={async (amount) => {
          await settleUp(person.person_id, { amount, paid_on: paidOn });
          onSaved();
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
