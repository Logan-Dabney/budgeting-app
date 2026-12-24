import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../api/client.ts';
import { saveAccountPerson } from '../api/accounts.ts';
import { AccountSheet } from './AccountSheet.tsx';
import { Sheet } from './Sheet.tsx';
import { WhosePicker } from './WhosePicker.tsx';
import { ErrorNote } from './ErrorNote.tsx';
import { longDate } from '../utils/dates.ts';
import { fmt } from '../utils/format.ts';
import { useError } from '../hooks/useError.ts';

export function DebtTermsSheet({
  debt,
  onClose,
  onSaved,
}: {
  debt: {
    account_id: string;
    name: string;
    subtype?: string | null;
    balance?: number;
    balance_current?: number | null;
    interest_rate: number | null;
    min_payment: number | null;
    next_payment_due?: string | null;
    from_lender?: boolean;
    terms_source?: string | null;
    /** Whose it is; left out where that isn't changed. */
    person_id?: number | null;
  };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [rate, setRate] = useState(debt.interest_rate ?? '');
  const [min, setMin] = useState(debt.min_payment ?? '');
  const [personId, setPersonId] = useState(debt.person_id ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api(`/accounts/${encodeURIComponent(debt.account_id)}/debt`, {
        method: 'PUT',
        body: { interest_rate: rate, min_payment: min },
      });
      if (personId !== (debt.person_id ?? null)) await saveAccountPerson(debt.account_id, personId);
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };
  const fromLender = debt.from_lender ?? debt.terms_source === 'plaid';
  if (fromLender) {
    return (
      <AccountSheet account={debt} onClose={onClose} onSaved={onSaved}>
        <dl className="facts">
          <div>
            <dt>Balance</dt>
            <dd>{fmt(debt.balance ?? debt.balance_current)}</dd>
          </div>
          <div>
            <dt>Interest rate</dt>
            <dd>{debt.interest_rate != null ? `${debt.interest_rate}%` : '—'}</dd>
          </div>
          <div>
            <dt>{debt.subtype === 'mortgage' ? 'Monthly payment' : 'Minimum payment'}</dt>
            <dd>{debt.min_payment != null ? fmt(debt.min_payment) : '—'}</dd>
          </div>
          {debt.next_payment_due && (
            <div>
              <dt>Next due</dt>
              <dd>{longDate(debt.next_payment_due)}</dd>
            </div>
          )}
        </dl>
        <p className="muted small">
          These come straight from your lender and update every sync, so there's nothing to enter.
        </p>
      </AccountSheet>
    );
  }
  return (
    <Sheet title={debt.name} onClose={onClose}>
      <dl className="facts">
        <div>
          <dt>Balance</dt>
          <dd>{fmt(debt.balance ?? debt.balance_current)}</dd>
        </div>
      </dl>
      <form className="form" onSubmit={save}>
        <label htmlFor="dt-rate">Interest rate (APR %)</label>
        <input
          id="dt-rate"
          inputMode="decimal"
          value={rate}
          onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))}
          placeholder="e.g. 24.99"
        />
        <label htmlFor="dt-min">Minimum payment</label>
        <div className="money-input">
          <span>$</span>
          <input
            id="dt-min"
            inputMode="decimal"
            value={min}
            onChange={(e) => setMin(e.target.value.replace(/[^0-9.]/g, ''))}
            placeholder="Leave empty to estimate"
          />
        </div>
        {debt.person_id !== undefined && <WhosePicker personId={personId} onChange={setPersonId} />}
        <ErrorNote error={error} />
        <button className="primary" disabled={saving}>
          Save
        </button>
      </form>
    </Sheet>
  );
}
