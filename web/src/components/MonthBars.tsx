import { useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { monthLabel, shortMonthName } from '../utils/dates.ts';
import { fmt0 } from '../utils/format.ts';

const CHART_HEIGHT = 90;

/** A bar's height, as a share of the tallest bar (never under 2%, so a $0 month still shows). */
export const barHeight = (value: number, max: number) => ({ height: `${Math.max(2, (value / max) * 100)}%` });

/** A bar's month in words, for one that may not be over. */
export const barLabel = (month: string, partial: boolean) => `${monthLabel(month)}${partial ? ' so far' : ''}`;

/** The months under a row of bars, whose labels already name them. At 12M every other name fits. */
export function MonthAxis({ months }: { months: string[] }) {
  return (
    <div className="mini-axis muted small" aria-hidden="true">
      {months.map((m, i) => (
        <span key={m}>{months.length > 6 && (months.length - 1 - i) % 2 ? '' : shortMonthName(m)}</span>
      ))}
    </div>
  );
}

/**
 * A chart of total spending by month. As in LineChart, a readout above the bars shows one month,
 * so a phone can read the amounts too. The bars are a radio group: tap or click a bar, or move with
 * the arrow keys, Home and End.
 */
export function MonthBars({
  values,
  months,
  shown: shownMonth,
  onPick,
  lastIsPartial = false,
  note = '',
}: {
  values: number[];
  months: string[];
  /** The month the readout shows: one of `months`. */
  shown: string;
  onPick: (month: string) => void;
  /** The last month isn't over: its bar is lighter and its label says so. */
  lastIsPartial?: boolean;
  /** Added to the readout after the month's name. */
  note?: string;
}) {
  const bars = useRef<(HTMLButtonElement | null)[]>([]);
  const max = Math.max(...values, 1);
  const last = values.length - 1;
  const shown = months.indexOf(shownMonth);
  const isPartial = (i: number) => lastIsPartial && i === last;
  // Arrows move one bar and wrap round, as in any radio group; Home and End go to either end.
  const onKeyDown = (e: KeyboardEvent) => {
    const before = shown === 0 ? last : shown - 1;
    const after = shown === last ? 0 : shown + 1;
    const keys: Partial<Record<string, number>> = {
      ArrowLeft: before,
      ArrowUp: before,
      ArrowRight: after,
      ArrowDown: after,
      Home: 0,
      End: last,
    };
    const to = keys[e.key];
    if (to === undefined) return;
    e.preventDefault();
    onPick(months[to]);
    bars.current[to]?.focus();
  };
  return (
    <figure className="chart">
      <figcaption className="chart-readout">
        <strong>{fmt0(values[shown])}</strong>
        <span className="muted small">
          {barLabel(shownMonth, isPartial(shown))}
          {note}
        </span>
      </figcaption>
      <div
        className="mini-bars"
        style={{ height: CHART_HEIGHT }}
        role="radiogroup"
        aria-label="Spending by month"
        onKeyDown={onKeyDown}
      >
        {values.map((v, i) => (
          <button
            key={months[i]}
            ref={(el) => {
              bars.current[i] = el;
            }}
            type="button"
            className="mini-bar-col"
            role="radio"
            aria-label={`${barLabel(months[i], isPartial(i))}: ${fmt0(v)}`}
            aria-checked={i === shown}
            tabIndex={i === shown ? 0 : -1}
            onClick={() => onPick(months[i])}
          >
            <span className={isPartial(i) ? 'mini-bar partial' : 'mini-bar'} style={barHeight(v, max)} />
          </button>
        ))}
      </div>
    </figure>
  );
}
