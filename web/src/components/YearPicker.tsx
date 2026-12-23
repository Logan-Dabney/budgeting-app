import { PeriodPicker } from './PeriodPicker.tsx';
import { useFirstMonth } from '../hooks/useFirstMonth.ts';

/** Goes back to the year of the first transaction, and on to `max`. */
export function YearPicker({ year, onChange, max }: { year: number; onChange: (year: number) => void; max: number }) {
  const first = useFirstMonth();
  return (
    <PeriodPicker
      period="year"
      label={String(year)}
      onPrevious={first && year <= Number(first.slice(0, 4)) ? null : () => onChange(year - 1)}
      onNext={year >= max ? null : () => onChange(year + 1)}
    />
  );
}
