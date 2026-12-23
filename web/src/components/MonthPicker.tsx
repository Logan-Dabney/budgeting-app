import { PeriodPicker } from './PeriodPicker.tsx';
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
    <PeriodPicker
      period="month"
      label={monthLabel(month)}
      onPrevious={min && previous < min ? null : () => onChange(previous)}
      onNext={max && next > max ? null : () => onChange(next)}
    />
  );
}
