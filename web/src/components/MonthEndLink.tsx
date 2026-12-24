import { monthLabel, monthName } from '../utils/dates.ts';
import { fmt0 } from '../utils/format.ts';

/** On Budget: the way to a month's Month end. `toPlan` is what the month has left over, while nothing is planned for it. */
export function MonthEndLink({ month, toPlan = null }: { month: string; toPlan?: number | null }) {
  return (
    <a className="card settings-row" href={`#/month-end?month=${month}`}>
      <span>
        <strong>
          {toPlan === null
            ? `Month end for ${monthLabel(month)}`
            : `${monthName(month)} is over, with ${fmt0(toPlan)} left to plan`}
        </strong>
        <span className="muted small">
          {toPlan === null
            ? 'What was left over, where it went, and the month’s report'
            : 'See where Month end suggests putting it'}
        </span>
      </span>
      <svg className="row-chevron" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 6l6 6-6 6" />
      </svg>
    </a>
  );
}
