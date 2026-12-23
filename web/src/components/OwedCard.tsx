import { useRef, useState } from 'react';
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
// be theirs. There only while something is open. `askAbout` (#/budget?owed=) opens it and scrolls to it, and
// asks about that payment first when there is a question about it.
export function OwedCard({
  navigate,
  askAbout = null,
  onChanged,
}: {
  navigate: Navigate;
  askAbout?: string | null;
  onChanged: () => void;
}) {
  const owed = useApi<OwedPart[]>(() => api('/owed'), []);
  const [open, setOpen] = useState<OwedPart | null>(null);
  const asked = usePaybackMatches(askAbout);
  const card = useRef<HTMLDivElement>(null);
  const { planned, around } = usePlannedMonth();
  const [toast, setToast] = useState<{ id: number; message: string; action: ToastAction } | null>(null);
  const say = (message: string, action: ToastAction) => setToast((t) => ({ id: (t?.id ?? 0) + 1, message, action }));
  // The button you tapped is gone: the keyboard goes on from the card's title.
  const focusCard = () => card.current?.querySelector<HTMLElement>('.fold-toggle')?.focus({ preventScroll: true });
  const parts = owed.data ?? [];
  const total = parts.reduce((sum, p) => sum + toCents(p.remaining), 0) / 100;
  // One question at a time, about a part that is still on the card. The next waits until the message about
  // the last is gone, so a second tap on Yes can't answer it.
  const next = asked.matches.find((m) => parts.some((p) => p.split_id === m.split_id));
  // One on screen stays when a better guess comes in: it must not change as you tap it. Only the payment you
  // came here for goes before it.
  const [shown, setShown] = useState<PaybackMatch | null>(null);
  const kept = next && next.transaction_id !== askAbout && shown ? asked.find(shown) : undefined;
  const match = toast ? undefined : (kept ?? next);
  if (match && match !== shown) setShown(match);
  const reload = () => {
    owed.reload();
    asked.reload();
    onChanged();
  };
  const link = async (m: PaybackMatch) => {
    await around(m.charge_date, m.payment_date, () =>
      addPayback(m.split_id, { transaction_id: m.transaction_id, amount: m.amount }),
    );
    say(`Linked ${fmt(m.amount)} from ${m.owed_by}.`, { label: 'Undo', onSelect: () => undo(m) });
    focusCard();
    reload();
  };
  const undo = async (m: PaybackMatch) => {
    setToast(null); // a second tap can't undo it twice
    try {
      await around(m.charge_date, m.payment_date, () => undoPayback(m.split_id, m.transaction_id));
      focusCard();
    } catch {
      say("That couldn't be undone.", { label: 'Try again', onSelect: () => undo(m) });
    }
    reload();
  };
  const sayNo = (m: PaybackMatch) => {
    asked.dismiss(m);
    say("OK, this phone won't ask about that one again.", {
      label: 'Undo',
      onSelect: () => {
        asked.askAgain(m);
        setToast(null);
        focusCard();
      },
    });
    focusCard();
  };
  return (
    <div ref={card}>
      <ErrorNote error={owed.error} onRetry={owed.reload} />
      {parts.length > 0 && asked.loaded && (
        <Section
          id="budget.owed"
          title="Owed to you"
          summary={fmt(total)}
          forceOpen={next !== undefined || asked.error !== null}
          show={askAbout !== null}
        >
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
      {toast && <Toast key={toast.id} message={toast.message} action={toast.action} onClose={() => setToast(null)} />}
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
    </div>
  );
}
