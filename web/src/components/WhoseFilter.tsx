import { toWhoseValue, useWhose } from '../hooks/useWhose.ts';

/** All, ours, mine or someone else's accounts. Shows nothing while one person uses the app. */
export function WhoseFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const options = useWhose();
  if (!options.length) return null;
  const all = [
    { value: '', label: 'All' },
    ...options.map((o) => ({ value: toWhoseValue(o.personId), label: o.label })),
  ];
  return (
    <div className="segmented wide whose whose-filter" role="group" aria-label="Whose accounts">
      {all.map((o) => (
        <button
          key={o.value}
          type="button"
          className={o.value === value ? 'on' : ''}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
