import { useFirstMonth } from '../hooks/useFirstMonth.ts';
import { shiftMonth, monthLabel } from '../utils/dates.ts';

// Goes back to the first month with a transaction, and on to `max` when given.
export function MonthPicker({
  month,
  onChange,
  max,
}: {
  month: string;
  onChange: (month: string) => void;
  max?: string;
}) {
  const min = useFirstMonth();
  const previous = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  return (
    <div className="month-picker">
      <button
        className="icon-btn"
        onClick={() => onChange(previous)}
        disabled={Boolean(min && previous < min)}
        aria-label="Previous month"
      >
        <Chevron dir="left" />
      </button>
      <span>{monthLabel(month)}</span>
      <button
        className="icon-btn"
        onClick={() => onChange(next)}
        disabled={Boolean(max && next > max)}
        aria-label="Next month"
      >
        <Chevron dir="right" />
      </button>
    </div>
  );
}

function Chevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={dir === 'left' ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
    </svg>
  );
}
