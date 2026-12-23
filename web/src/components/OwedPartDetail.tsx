import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { OwedPart, Payback } from '../../../shared/types/owed.ts';
import { api } from '../api/client.ts';
import { addPayback, deletePayback, setOwedClosed } from '../api/owed.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { LoadingRows } from './LoadingRows.tsx';
import { PaybackAmount } from './PaybackAmount.tsx';
import { PlannedMonthNote } from './PlannedMonthNote.tsx';
import { MAX_TRANSACTIONS, PAYBACK_LOOKBACK_DAYS } from '../constants.ts';
import { localToday, monthName, shiftDay, shortDateWithYear } from '../utils/dates.ts';
import { fmt, toCents } from '../utils/format.ts';
import { useSheetTop } from '../hooks/useSheetTop.ts';
import { usePlannedMonth } from '../hooks/usePlannedMonth.ts';
import { useApi } from '../hooks/useApi.ts';
import { useError } from '../hooks/useError.ts';

// Money that came in, from GET /api/transactions.
interface MoneyIn {
  transaction_id: string;
  date: string;
  name: string;
  merchant_name: string | null;
  display_name: string | null;
  account_name: string;
  amount: number;
  pending: boolean | number;
  pays_back?: number;
  splits?: unknown[];
}

const nameOf = (t: MoneyIn) => t.display_name || t.merchant_name || t.name;
const unusedCents = (t: MoneyIn) => -toCents(t.amount) - toCents(t.pays_back ?? 0);
// Rows of the payment list before "Show more".
const PAYMENTS_SHOWN = 8;

// What one person owes you for one charge: what came back so far, and the ways to settle the rest. It is
// the inside of a sheet, on Budget and in a transaction's.
export function OwedPartDetail({
  part: given,
  onChanged,
  footer,
}: {
  part: OwedPart;
  onChanged: (part: OwedPart) => void;
  /** Under the overview, not under a payment being linked. */
  footer: ReactNode;
}) {
  const [part, setPart] = useState(given);
  const [mode, setMode] = useState<'view' | 'link' | 'cash'>('view');
  const [picked, setPicked] = useState<MoneyIn | null>(null);
  const [paidOn, setPaidOn] = useState(localToday());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useError();
  const { planned, around } = usePlannedMonth();
  const charge = encodeURIComponent(part.transaction_id);
  const paybacks = useApi<Payback[]>(
    async () => (await api(`/transactions/${charge}/paybacks`)).filter((p: Payback) => p.split_id === part.split_id),
    [part.split_id, part.paid_back],
  );
  const open = part.remaining > 0;
  const box = useRef<HTMLDivElement>(null);
  useSheetTop(box, picked ? 'amount' : mode);

  const changed = (now: OwedPart) => {
    setPart(now);
    setMode('view');
    setPicked(null);
    onChanged(now);
  };
  const run = async (step: () => Promise<OwedPart>) => {
    setBusy(true);
    setError(null);
    try {
      changed(await step());
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  };

  const step = picked ? (
    <PaybackAmount
      most={Math.min(unusedCents(picked), toCents(part.remaining)) / 100}
      submitLabel="Link this payment"
      onCancel={() => setPicked(null)}
      onSubmit={async (amount) => {
        changed(
          await around(part.date, picked.date, () =>
            addPayback(part.split_id, { transaction_id: picked.transaction_id, amount }),
          ),
        );
      }}
    >
      <p>
        {nameOf(picked)}, {fmt(-picked.amount)} on {shortDateWithYear(picked.date)}.{' '}
        {picked.pays_back ? `${fmt(unusedCents(picked) / 100)} of it isn't linked yet. ` : ''}
        {part.owed_by} still owes you {fmt(part.remaining)}.
      </p>
    </PaybackAmount>
  ) : mode === 'link' ? (
    <PaymentPicker
      part={part}
      linked={(paybacks.data ?? []).map((p) => p.transaction_id)}
      onPick={setPicked}
      onCancel={() => setMode('view')}
    />
  ) : mode === 'cash' ? (
    <PaybackAmount
      most={part.remaining}
      submitLabel="Save cash payment"
      onCancel={() => setMode('view')}
      onSubmit={async (amount) => changed(await addPayback(part.split_id, { cash: true, amount, paid_on: paidOn }))}
    >
      <p className="muted small">Cash isn't in an account, so month end doesn't count it as money you have.</p>
      <label htmlFor="cash-day">Day</label>
      <input
        id="cash-day"
        type="date"
        value={paidOn}
        max={localToday()}
        required
        onChange={(e) => setPaidOn(e.target.value)}
      />
    </PaybackAmount>
  ) : null;
  if (step) return <div ref={box}>{step}</div>;

  return (
    <div className="form owed-detail" ref={box}>
      <dl className="facts">
        <div>
          <dt>Charge</dt>
          <dd>{part.name}</dd>
        </div>
        <div>
          <dt>Date</dt>
          <dd>{shortDateWithYear(part.date)}</dd>
        </div>
        <div>
          <dt>{part.owed_by}'s part</dt>
          <dd>{fmt(part.amount)}</dd>
        </div>
        {part.paid_back > 0 && (
          <div>
            <dt>Paid back</dt>
            <dd>{fmt(part.paid_back)}</dd>
          </div>
        )}
        <div>
          <dt>{part.closed_on ? 'Not expected' : 'Still owed'}</dt>
          <dd>{open ? fmt(part.remaining) : 'All paid back ✓'}</dd>
        </div>
      </dl>
      <PlannedMonthNote month={planned} />
      {open && part.closed_on && (
        <p className="note">
          You stopped expecting this on {shortDateWithYear(part.closed_on)}, so {fmt(part.remaining)} counts as your
          spending in {monthName(part.date.slice(0, 7))}.
        </p>
      )}
      <ErrorNote error={paybacks.error} onRetry={paybacks.reload} />
      {(paybacks.data?.length ?? 0) > 0 && (
        <>
          <h3 className="sheet-sub">Payments</h3>
          <ul className="list tight roomy">
            {paybacks.data?.map((p) => (
              <li key={p.id} className="acct">
                <div>
                  <span>{p.transaction_id ? p.payment_name : 'Cash'}</span>
                  <span className="muted small">
                    {fmt(p.amount)} · {shortDateWithYear(p.date)}
                  </span>
                </div>
                <button
                  type="button"
                  className="link"
                  disabled={busy}
                  aria-label={`${p.transaction_id ? 'Unlink' : 'Remove'} ${fmt(p.amount)} from ${shortDateWithYear(p.date)}`}
                  onClick={() =>
                    run(() =>
                      p.transaction_id ? around(part.date, p.date, () => deletePayback(p.id)) : deletePayback(p.id),
                    )
                  }
                >
                  {p.transaction_id ? 'Unlink' : 'Remove'}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <ErrorNote error={error} />
      {open && (
        <>
          <button type="button" className="primary" onClick={() => setMode('link')}>
            {part.closed_on ? 'Link a late payment' : 'Link a payment'}
          </button>
          <button type="button" className="secondary" onClick={() => setMode('cash')}>
            Paid me in cash
          </button>
          {part.closed_on ? (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => run(() => setOwedClosed(part.split_id, false))}
            >
              Expect it again
            </button>
          ) : (
            <>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => run(() => setOwedClosed(part.split_id, true))}
              >
                Stop expecting it
              </button>
              <p className="muted small">
                That counts {fmt(part.remaining)} as your spending again, in {monthName(part.date.slice(0, 7))}. You can
                still link a late payment.
              </p>
            </>
          )}
        </>
      )}
      {footer}
    </div>
  );
}

// Money that came in since about a month before the charge, the likeliest first: the same amount, then their
// name, then the newest.
function PaymentPicker({
  part,
  linked,
  onPick,
  onCancel,
}: {
  part: OwedPart;
  /** Payments already linked to this part: one is linked once. */
  linked: (string | null)[];
  onPick: (t: MoneyIn) => void;
  onCancel: () => void;
}) {
  const [q, setQ] = useState('');
  const [showAll, setShowAll] = useState(false);
  const found = useApi<MoneyIn[]>(
    () =>
      api(
        `/transactions?${new URLSearchParams({
          from: shiftDay(part.date, -PAYBACK_LOOKBACK_DAYS),
          limit: String(MAX_TRANSACTIONS),
        })}`,
      ),
    [part.date],
  );
  const who = part.owed_by.toLowerCase();
  const words = (t: MoneyIn) => `${t.display_name ?? ''} ${t.merchant_name ?? ''} ${t.name}`.toLowerCase();
  const score = (t: MoneyIn) => (unusedCents(t) === toCents(part.remaining) ? 2 : 0) + (words(t).includes(who) ? 1 : 0);
  const needle = q.trim().toLowerCase();
  const incoming = (found.data ?? []).filter((t) => t.amount < 0);
  const usable = incoming
    .filter((t) => !t.pending && !t.splits?.length && !linked.includes(t.transaction_id) && unusedCents(t) > 0)
    .filter((t) => !needle || `${words(t)} ${fmt(-t.amount)}`.includes(needle))
    .sort((a, b) => score(b) - score(a) || b.date.localeCompare(a.date));
  const shown = showAll ? usable : usable.slice(0, PAYMENTS_SHOWN);
  const pending = incoming.some((t) => t.pending);
  return (
    <div className="form">
      <label htmlFor="payment-search">Which payment is from {part.owed_by}?</label>
      <input
        id="payment-search"
        type="search"
        placeholder="Search by name or amount"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <ErrorNote error={found.error} onRetry={found.reload} />
      {!found.data && found.loading && <LoadingRows label="Loading payments" rows={3} />}
      {found.data && !usable.length && (
        <p className="empty">
          {needle
            ? `No money in matches “${q.trim()}”.`
            : `No money has come in since ${shortDateWithYear(shiftDay(part.date, -PAYBACK_LOOKBACK_DAYS))} that isn't linked yet.`}
        </p>
      )}
      <ul className="list tight">
        {shown.map((t) => (
          <li key={t.transaction_id}>
            <button type="button" className="txn" onClick={() => onPick(t)}>
              <div className="txn-main">
                <span className="txn-name">{nameOf(t)}</span>
                <span className="txn-meta muted">
                  {shortDateWithYear(t.date)} · {t.account_name}
                  {t.pays_back ? ` · ${fmt(unusedCents(t) / 100)} not linked yet` : ''}
                </span>
              </div>
              <span className="amount pos">+{fmt(-t.amount)}</span>
            </button>
          </li>
        ))}
      </ul>
      {usable.length > shown.length && (
        <button type="button" className="link" onClick={() => setShowAll(true)}>
          Show {usable.length - shown.length} more
        </button>
      )}
      {pending && <p className="muted small">A pending payment shows here once it posts.</p>}
      <button type="button" className="secondary" onClick={onCancel}>
        Back
      </button>
    </div>
  );
}
