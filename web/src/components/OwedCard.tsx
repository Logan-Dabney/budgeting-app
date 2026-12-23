import { useState } from 'react';
import type { OwedPart } from '../../../shared/types/owed.ts';
import type { Navigate } from '../App.tsx';
import { api } from '../api/client.ts';
import { ErrorNote } from './ErrorNote.tsx';
import { OwedPartDetail } from './OwedPartDetail.tsx';
import { Section } from './Section.tsx';
import { Sheet } from './Sheet.tsx';
import { daysAgo } from '../utils/dates.ts';
import { fmt, toCents } from '../utils/format.ts';
import { useApi } from '../hooks/useApi.ts';

// The card on Budget for money you're owed back, oldest charge first. There only while something is open.
export function OwedCard({ navigate, onChanged }: { navigate: Navigate; onChanged: () => void }) {
  const owed = useApi<OwedPart[]>(() => api('/owed'), []);
  const [open, setOpen] = useState<OwedPart | null>(null);
  const parts = owed.data ?? [];
  if (owed.error) return <ErrorNote error={owed.error} onRetry={owed.reload} />;
  const total = parts.reduce((sum, p) => sum + toCents(p.remaining), 0) / 100;
  return (
    <>
      {parts.length > 0 && (
        <Section id="budget.owed" title="Owed to you" summary={fmt(total)}>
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
      {open && (
        <Sheet title={`Owed by ${open.owed_by}`} onClose={() => setOpen(null)}>
          <OwedPartDetail
            part={open}
            onChanged={() => {
              owed.reload();
              onChanged();
            }}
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
