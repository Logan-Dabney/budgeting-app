import { useWhose } from '../hooks/useWhose.ts';

/** "Whose is it?" in an account's sheet. Shows nothing while one person uses the app. */
export function WhosePicker({
  personId,
  onChange,
}: {
  personId: number | null;
  onChange: (personId: number | null) => void;
}) {
  const options = useWhose();
  if (!options.length) return null;
  return (
    <>
      <span className="field-label" id="whose-label">
        Whose is it?
      </span>
      <div className="segmented wide whose" role="radiogroup" aria-labelledby="whose-label">
        {options.map((o) => (
          <button
            key={o.label}
            type="button"
            role="radio"
            className={o.personId === personId ? 'on' : ''}
            aria-checked={o.personId === personId}
            onClick={() => onChange(o.personId)}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="muted small">Only a label: everyone still sees the account, and it counts the same.</p>
    </>
  );
}
