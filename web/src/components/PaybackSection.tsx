import { useState } from 'react';
import type { OwedPart, Payback, PaybackMatch } from '../../../shared/types/owed.ts';
import { api } from '../api/client.ts';
import { addPayback, deletePayback } from '../api/owed.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { PaybackQuestion } from './PaybackQuestion.tsx';
import { PaybackAmount } from './PaybackAmount.tsx';
import { PlannedMonthNote } from './PlannedMonthNote.tsx';
import { shortDateWithYear } from '../utils/dates.ts';
import { fmt, toCents } from '../utils/format.ts';
import { usePlannedMonth } from '../hooks/usePlannedMonth.ts';
import { useApi } from '../hooks/useApi.ts';
import { usePaybackMatches } from '../hooks/usePaybackMatches.ts';
import { useError } from '../hooks/useError.ts';

// In the sheet of money that came in: the charges it pays back, and linking it to one that's still owed. It
// can cover several. Nothing shows while nobody owes you and it pays nothing back.
export function PaybackSection({
  txn,
  onChanged,
}: {
  txn: { transaction_id: string; date: string; amount: number; pending: boolean | number; only_you?: number };
  /** With how much of it pays you back now. */
  onChanged: (paysBack: number) => void;
}) {
  const linked = useApi<Payback[]>(
    () => api(`/transactions/${encodeURIComponent(txn.transaction_id)}/paybacks`),
    [txn.transaction_id],
  );
  const owed = useApi<OwedPart[]>(() => api('/owed'), []);
  const asked = usePaybackMatches(txn.transaction_id);
  // Your answer here, until the sheet closes: it asks once a visit, so a second tap can't answer the next question.
  const [answered, setAnswered] = useState<{ no: PaybackMatch | null } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<OwedPart | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useError();
  const { planned, around } = usePlannedMonth();

  const links = linked.data ?? [];
  const linkedCents = links.reduce((sum, p) => sum + toCents(p.amount), 0);
  const unused = -toCents(txn.amount) - linkedCents;
  // A payment is linked to a charge once: a changed amount means unlinking it first.
  const open = (owed.data ?? []).filter((o) => !links.some((p) => p.split_id === o.split_id));
  const match = answered ? undefined : asked.matches.find((m) => m.transaction_id === txn.transaction_id);
  const loadError = linked.error ?? owed.error ?? asked.error;
  const loadErrors = (
    <ErrorNote
      error={loadError}
      onRetry={() => {
        if (linked.error) linked.reload();
        if (owed.error) owed.reload();
        if (asked.error) asked.reload();
      }}
    />
  );
  if (!linked.data || (!links.length && !open.length))
    return (
      <>
        {loadErrors}
        <PlannedMonthNote month={planned} />
      </>
    );

  const refresh = async (paysBackCents: number) => {
    setPicked(null);
    setChoosing(false);
    onChanged(paysBackCents / 100);
    await Promise.all([linked.reload(), owed.reload(), asked.reload()]);
  };
  const unlink = async (p: Payback) => {
    setBusy(true);
    setError(null);
    try {
      await around(p.charge_date, txn.date, () => deletePayback(p.id));
      await refresh(linkedCents - toCents(p.amount));
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  };

  return (
    <section className="payback-section">
      {links.length > 0 && (
        <>
          <h3 className="sheet-sub">Pays you back for</h3>
          <ul className="list tight roomy">
            {links.map((p) => (
              <li key={p.id} className="acct">
                <div>
                  <span>{p.charge_name}</span>
                  <span className="muted small">
                    {fmt(p.amount)} from {p.owed_by} · {shortDateWithYear(p.charge_date)}
                  </span>
                </div>
                <button
                  type="button"
                  className="link"
                  disabled={busy}
                  aria-label={`Unlink ${fmt(p.amount)} from ${p.charge_name}`}
                  onClick={() => unlink(p)}
                >
                  Unlink
                </button>
              </li>
            ))}
          </ul>
          <p className="muted small">
            {unused > 0
              ? `The other ${fmt(unused / 100)} counts under the category below.`
              : "All of it pays you back, so it doesn't count as income."}
          </p>
        </>
      )}
      {loadErrors}
      <PlannedMonthNote month={planned} />
      <ErrorNote error={error} />
      {match && !picked && !choosing && (
        <PaybackQuestion
          key={match.split_id}
          match={match}
          onYes={async () => {
            await around(match.charge_date, match.payment_date, () =>
              addPayback(match.split_id, { transaction_id: match.transaction_id, amount: match.amount }),
            );
            setAnswered({ no: null });
            await refresh(linkedCents + toCents(match.amount));
          }}
          onNo={() => {
            asked.dismiss(match);
            setAnswered({ no: match });
          }}
        />
      )}
      {answered?.no && !picked && !choosing && (
        <p className="muted small" role="status">
          OK, this phone won't ask whether it is from {answered.no.owed_by} again.{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              if (answered.no) asked.askAgain(answered.no);
              setAnswered(null);
            }}
          >
            Undo
          </button>
        </p>
      )}
      {picked ? (
        <PaybackAmount
          key={picked.split_id}
          most={Math.min(unused, toCents(picked.remaining)) / 100}
          submitLabel={`Link to ${picked.owed_by}'s part`}
          onCancel={() => setPicked(null)}
          onSubmit={async (amount) => {
            await around(picked.date, txn.date, () =>
              addPayback(picked.split_id, { transaction_id: txn.transaction_id, amount }),
            );
            await refresh(linkedCents + toCents(amount));
          }}
        >
          <p>
            {picked.owed_by} owes you {fmt(picked.remaining)} for {picked.name} on {shortDateWithYear(picked.date)}.
            {links.length > 0 && ` ${fmt(unused / 100)} of this payment isn't linked yet.`}
          </p>
        </PaybackAmount>
      ) : choosing ? (
        <>
          <h3 className="sheet-sub">What does it pay back?</h3>
          <ul className="list tight">
            {open.map((o) => (
              <li key={o.split_id}>
                <button type="button" className="txn" onClick={() => setPicked(o)}>
                  <div className="txn-main">
                    <span className="txn-name">{o.owed_by}</span>
                    <span className="txn-meta muted">
                      {o.name} · {shortDateWithYear(o.date)}
                    </span>
                  </div>
                  <span className="amount">{fmt(o.remaining)}</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="link" onClick={() => setChoosing(false)}>
            Cancel
          </button>
        </>
      ) : unused > 0 && open.length > 0 && !txn.only_you ? (
        txn.pending ? (
          <p className="muted small">If this pays you back, you can link it once it posts.</p>
        ) : (
          <button type="button" className="secondary" onClick={() => setChoosing(true)}>
            {match
              ? 'It pays back something else'
              : links.length
                ? 'It pays back another charge too'
                : 'This pays me back'}
          </button>
        )
      ) : null}
    </section>
  );
}
