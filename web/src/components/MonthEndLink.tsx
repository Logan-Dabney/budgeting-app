import { monthLabel, monthName } from '../utils/dates.ts';
import { fmt0 } from '../utils/format.ts';

/** A month's Month end. `from` is the month Budget was on, for Month end's own way back there. */
export const monthEndHref = (month: string, from?: string | null) =>
  `#/month-end?month=${month}${from ? `&from=${from}` : ''}`;

/**
 * On Budget: the way to a month's Month end. `toPlan` is what the month has left over, while nothing is
 * planned for it. `from` is the month Budget shows when it isn't this one, for the way back.
 */
export function MonthEndLink({ month, toPlan = null, from }: { month: string; toPlan?: number | null; from?: string }) {
  return (
    <a className="card settings-row" href={monthEndHref(month, from)}>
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
