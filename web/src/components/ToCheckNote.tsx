import type { MonthToCheck } from '../../../shared/types/transactions.ts';
import type { Navigate } from '../App.tsx';
import { plural } from '../utils/format.ts';

/** On Month end: some of the month's categories are the app's guess and not checked yet, so its numbers may be off. */
export function ToCheckNote({
  month,
  months,
  navigate,
}: {
  month: string;
  months: MonthToCheck[] | null;
  navigate: Navigate;
}) {
  const count = months?.find((m) => m.month === month)?.count ?? 0;
  if (!count) return null;
  return (
    <div className="note to-check-note">
      The app picked the category of {plural(count, 'transaction')} you haven’t checked yet.
      <button className="as-link" onClick={() => navigate('activity', { check: '1', month })}>
        Check {count === 1 ? 'it' : 'them'}
      </button>
    </div>
  );
}
