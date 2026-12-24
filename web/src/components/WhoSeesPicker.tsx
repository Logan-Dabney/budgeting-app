import { useContext } from 'react';
import { PeopleContext, PersonContext } from '../hooks/usePerson.ts';

/** "Who sees it?" for an account or a bank: everyone, or only you, and what that means. */
export function WhoSeesPicker({
  label = 'Who sees it?',
  onlyMe,
  was = null,
  onChange,
}: {
  label?: string;
  onlyMe: boolean;
  /** What it is now; null for one that isn't in the app yet. */
  was?: boolean | null;
  onChange: (onlyMe: boolean) => void;
}) {
  const me = useContext(PersonContext);
  const people = useContext(PeopleContext);
  const others = people.filter((p) => p.id !== me?.id);
  const one = others.length === 1;
  const them = one ? others[0].name : 'the others';
  const uncounted = 'it isn’t in the budget, bills, alerts or net worth';
  const note = !onlyMe
    ? was && others.length > 0
      ? `When you save, ${them} ${one ? 'sees' : 'see'} it with its whole history, also from while it was private.`
      : null
    : was === false
      ? `From today only you see it, and ${uncounted}. What came before stays as it was. ${one ? them : 'The others'} ${one ? 'hears' : 'hear'} that you made an account private, but not which one.`
      : `Only you see it, so ${uncounted}.`;
  const options = [
    { value: false, text: 'Everyone' },
    { value: true, text: 'Only me' },
  ];
  return (
    <>
      <span className="field-label" id="sees-label">
        {label}
      </span>
      <div className="segmented wide whose" role="radiogroup" aria-labelledby="sees-label">
        {options.map((o) => (
          <button
            key={o.text}
            type="button"
            role="radio"
            className={o.value === onlyMe ? 'on' : ''}
            aria-checked={o.value === onlyMe}
            onClick={() => onChange(o.value)}
          >
            {o.text}
          </button>
        ))}
      </div>
      {note && (
        <p className="muted small" role="status">
          {note}
          {onlyMe && me?.role === 'member' && ` ${people[0].name} runs the server and could still look it up there.`}
        </p>
      )}
    </>
  );
}
