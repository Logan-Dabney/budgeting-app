import { useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError } from '../api/client.ts';
import type { SimplefinKindOption } from '../../../shared/types/simplefin.ts';
import type { LinkedAccount } from '../types/accounts.ts';
import { useIsOwner } from '../hooks/usePerson.ts';
import { useError } from '../hooks/useError.ts';
import { longDate } from '../utils/dates.ts';
import { fmt, isDebt } from '../utils/format.ts';
import { AccountPeopleFields, getAccountPeople } from './AccountPeopleFields.tsx';
import { ErrorNote } from './ErrorNote.tsx';
import { saveAccountPeople } from '../api/accounts.ts';
import { Sheet } from './Sheet.tsx';

/**
 * A SimpleFIN account: what it is, since SimpleFIN doesn't say, and for a debt its rate and payment.
 * One SimpleFIN stopped sending can be removed.
 */
export function SimplefinAccountSheet({
  account,
  kinds,
  mayBeBack,
  onClose,
  onSaved,
}: {
  account: LinkedAccount;
  kinds: SimplefinKindOption[];
  /** An account waits for the owner to say whether it is this one: removing this one would lose that answer. */
  mayBeBack: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isOwner = useIsOwner();
  const now = kinds.find((k) => k.type === account.type && k.subtype === account.subtype)?.id ?? '';
  const [kind, setKind] = useState(now);
  const [rate, setRate] = useState(String(account.interest_rate ?? ''));
  const [min, setMin] = useState(String(account.min_payment ?? ''));
  const [people, setPeople] = useState(getAccountPeople(account));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useError();
  const picked = kinds.find((k) => k.id === kind);
  const debt = isDebt(picked ?? account);
  const path = encodeURIComponent(account.account_id);

  // Returns false when the owner decides to keep the transactions the change would remove.
  const saveKind = async () => {
    const put = (removeTransactions: boolean) =>
      api(`/accounts/${path}/kind`, { method: 'PUT', body: { kind, remove_transactions: removeTransactions } });
    try {
      await put(false);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 409) throw err;
      if (!isOwner)
        throw new Error(
          'That would delete the account’s transactions, so only the person who runs this app can do it.',
          { cause: err },
        );
      if (!window.confirm(`${err.message}\n\nChange it anyway?`)) return false;
      await put(true);
    }
    return true;
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (kind !== now && !(await saveKind())) return;
      if (debt) {
        await api(`/accounts/${path}/debt`, { method: 'PUT', body: { interest_rate: rate, min_payment: min } });
      }
      await saveAccountPeople(account.account_id, getAccountPeople(account), people);
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Remove ${account.name}? Its transactions are deleted from the app too.`)) return;
    setSaving(true);
    setError(null);
    try {
      await api(`/simplefin/accounts/${path}`, { method: 'DELETE' });
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet title={account.name} onClose={onClose}>
      {account.missing_since ? (
        <p className="note warn">
          SimpleFIN stopped sending this account on {longDate(account.missing_since)}.{' '}
          {mayBeBack
            ? 'It may have come back as a new one. Answer “Is this an account you already have?” in Manage accounts first.'
            : isOwner
              ? 'Its balance is from before then and still counts. If you closed it, remove it. If not, check the bank on SimpleFIN’s site.'
              : 'Its balance is from before then and still counts. The person who runs this app can remove it.'}
        </p>
      ) : (
        account.sync_error && <p className="note error">{account.sync_error}</p>
      )}
      <dl className="facts">
        <div>
          <dt>Balance</dt>
          <dd>{fmt(account.balance_current)}</dd>
        </div>
        {account.institution_name && (
          <div>
            <dt>Bank</dt>
            <dd>{account.institution_name}</dd>
          </div>
        )}
      </dl>
      <form className="form" onSubmit={save}>
        <label htmlFor="sf-kind">What is it?</label>
        <select id="sf-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          {!now && <option value="">Choose…</option>}
          {kinds.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
        <p className="muted small">
          SimpleFIN doesn’t say, so the app starts with a guess from the name. Checking, savings and cards bring in
          transactions. The others only show a balance.
        </p>
        {debt && (
          <>
            <label htmlFor="sf-rate">Interest rate (APR %)</label>
            <input
              id="sf-rate"
              inputMode="decimal"
              value={rate}
              onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))}
              placeholder="e.g. 24.99"
            />
            <label htmlFor="sf-min">{kind === 'card' ? 'Minimum payment' : 'Monthly payment'}</label>
            <div className="money-input">
              <span>$</span>
              <input
                id="sf-min"
                inputMode="decimal"
                value={min}
                onChange={(e) => setMin(e.target.value.replace(/[^0-9.]/g, ''))}
                placeholder="Leave empty to estimate"
              />
            </div>
          </>
        )}
        <AccountPeopleFields account={account} value={people} onChange={setPeople} />
        <ErrorNote error={error} />
        <button className="primary" disabled={saving}>
          Save
        </button>
        {isOwner && account.missing_since && !mayBeBack && (
          <button type="button" className="secondary danger remove-account" onClick={remove} disabled={saving}>
            Remove account
          </button>
        )}
      </form>
    </Sheet>
  );
}
