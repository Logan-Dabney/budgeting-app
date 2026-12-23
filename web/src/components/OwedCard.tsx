import { useState } from 'react';
import type { OwedPart, PaybackMatch } from '../../../shared/types/owed.ts';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { addPayback, undoPayback } from '../api/owed.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { OwedPartDetail } from './OwedPartDetail.tsx';
import { PaybackQuestion } from './PaybackQuestion.tsx';
import { PlannedMonthNote } from './PlannedMonthNote.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import { Toast } from './Toast.tsx';
import type { ToastAction } from './Toast.tsx';
import { daysAgo } from '../utils/dates.ts';
import { fmt, toCents } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';
import { usePaybackMatches } from '../hooks/usePaybackMatches.ts';
import { usePlannedMonth } from '../hooks/usePlannedMonth.ts';

// The card on Budget for money you're owed back, oldest charge first, and money that came in and may
// be theirs. There only while something is open.
export function OwedCard({ navigate, onChanged }: { navigate: Navigate; onChanged: () => void }) {
  const owed = useApi<OwedPart[]>(() => api('/owed'), []);
  const [open, setOpen] = useState<OwedPart | null>(null);
  const asked = usePaybackMatches();
  const { planned, around } = usePlannedMonth();
  const [toast, setToast] = useState<{ message: string; action: ToastAction } | null>(null);
  const parts = owed.data ?? [];
  if (owed.error) return <ErrorNote error={owed.error} onRetry={owed.reload} />;
  const total = parts.reduce((sum, p) => sum + toCents(p.remaining), 0) / 100;
  // One question at a time, about a part that is still on the card.
  const match = asked.matches.find((m) => parts.some((p) => p.split_id === m.split_id));
  const reload = () => {
    owed.reload();
    asked.reload();
    onChanged();
  };
  const link = async (m: PaybackMatch) => {
    await around(m.charge_date, m.payment_date, () =>
      addPayback(m.split_id, { transaction_id: m.transaction_id, amount: m.amount }),
    );
    setToast({
      message: `Linked ${fmt(m.amount)} from ${m.owed_by}.`,
      action: { label: 'Undo', onSelect: () => undo(m) },
    });
    reload();
  };
  const undo = async (m: PaybackMatch) => {
    try {
      await around(m.charge_date, m.payment_date, () => undoPayback(m.split_id, m.transaction_id));
      setToast(null);
    } catch {
      setToast({
        message: "That couldn't be undone.",
        action: { label: 'Try again', onSelect: () => undo(m) },
      });
    }
    reload();
  };
  const sayNo = (m: PaybackMatch) => {
    asked.dismiss(m);
    setToast({
      message: "OK, it won't ask about that one again.",
      action: {
        label: 'Undo',
        onSelect: () => {
          asked.askAgain(m);
          setToast(null);
        },
      },
    });
  };
  return (
    <>
      {parts.length > 0 && asked.loaded && (
        <Section id="budget.owed" title="Owed to you" summary={fmt(total)} forceOpen={match !== undefined}>
          <ErrorNote error={asked.error} onRetry={asked.reload} />
          {match && (
            <PaybackQuestion
              key={`${match.split_id}:${match.transaction_id}`}
              match={match}
              onYes={() => link(match)}
              onNo={() => sayNo(match)}
            />
          )}
          <ul className="list tight">
            {parts.map((p) => (
              <li key={p.split_id}>
                <button className="txn" onClick={() => setOpen(p)}>
                  <div className="txn-main">
                    <span className="txn-name">{p.owed_by}</span>
                    <span className="txn-meta muted">
                      {p.name} · {daysAgo(p.date)}
                      {p.paid_back > 0 ? ` · ${fmt(p.paid_back)} paid back` : ''}
                    </span>
                  </div>
                  <span className="amount">{fmt(p.remaining)}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="muted small">It isn't in your spending, and month end leaves it out until it's back.</p>
        </Section>
      )}
      <PlannedMonthNote month={planned} />
      {toast && <Toast message={toast.message} action={toast.action} onClose={() => setToast(null)} />}
      {open && (
        <Sheet title={`Owed by ${open.owed_by}`} onClose={() => setOpen(null)}>
          <OwedPartDetail
            part={open}
            onChanged={reload}
            footer={
              <button
                type="button"
                className="link"
                onClick={() => navigate('activity', { month: open.date.slice(0, 7), q: open.name })}
              >
                See the charge in Activity
              </button>
            }
          />
        </Sheet>
      )}
    </>
  );
}
