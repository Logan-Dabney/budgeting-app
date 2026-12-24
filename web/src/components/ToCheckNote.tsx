import type { Navigate } from '../App.tsx';
import { useMonthsToCheck } from '../hooks/useMonthsToCheck.ts';
import { plural } from '../utils/format.ts';

/** On Month end: nobody has checked some of the month's categories yet, so its numbers may change. */
export function ToCheckNote({
  month,
  from,
  navigate,
}: {
  month: string;
  /** Month end's own `from`, so that it's still there on the way back. */
  from: string | null;
  navigate: Navigate;
}) {
  const count = useMonthsToCheck().months.find((m) => m.month === month)?.count;
  if (!count) return null;
  return (
    <div className="note to-check-note">
      {plural(count, 'transaction')} {count === 1 ? 'is' : 'are'} still to check, so these numbers may change.
      <button className="as-link" onClick={() => navigate('activity', { check: '1', month, ...(from && { from }) })}>
        Check {count === 1 ? 'it' : 'them'}
      </button>
    </div>
  );
}
