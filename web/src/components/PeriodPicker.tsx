/** The month or year a screen shows, with an arrow each way. An arrow with nowhere to go (null) is off. */
export function PeriodPicker({
  period,
  label,
  onPrevious,
  onNext,
}: {
  period: 'month' | 'year';
  label: string;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
}) {
  return (
    <div className="month-picker">
      <button
        className="icon-btn"
        onClick={onPrevious ?? undefined}
        disabled={!onPrevious}
        aria-label={`Previous ${period}`}
      >
        <Chevron dir="left" />
      </button>
      <span>{label}</span>
      <button className="icon-btn" onClick={onNext ?? undefined} disabled={!onNext} aria-label={`Next ${period}`}>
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
