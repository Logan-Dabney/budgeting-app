import { monthLabel } from '../utils/dates.ts';

// A payment linked or unlinked in a month you had already planned (usePlannedMonth).
export function PlannedMonthNote({ month }: { month: string | null }) {
  if (!month) return null;
  return (
    <p className="note" role="status">
      You already divided up {monthLabel(month)}'s leftover, and this can change how much there was.{' '}
      <a href={`#/month-end?month=${month}`}>Check month end</a>
    </p>
  );
}
