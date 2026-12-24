import { useState } from 'react';
import { Sheet } from './Sheet.tsx';
import { WhoSeesPicker } from './WhoSeesPicker.tsx';

const NAMES: Record<string, string> = { investments: 'brokerage', liabilities: 'lender' };

/** With several people: who sees what is about to be linked, asked before any of it comes in. */
export function LinkAudienceSheet({
  kind,
  busy,
  onClose,
  onContinue,
}: {
  kind: string;
  busy: boolean;
  onClose: () => void;
  onContinue: (onlyMe: boolean) => void;
}) {
  const [onlyMe, setOnlyMe] = useState(false);
  const name = NAMES[kind] ?? 'bank';
  return (
    <Sheet title={`Link a ${name}`} closeLabel="Cancel" onClose={onClose}>
      {/* Not a <form>: Cancel would send one with a change. */}
      <div className="form">
        <WhoSeesPicker label={`Who sees this ${name}?`} onlyMe={onlyMe} onChange={setOnlyMe} />
        <p className="muted small">This is for all its accounts. You can change it for each one later.</p>
        <button className="primary" disabled={busy} onClick={() => onContinue(onlyMe)}>
          Continue
        </button>
      </div>
    </Sheet>
  );
}
