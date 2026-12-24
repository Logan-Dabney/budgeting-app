import { useContext } from 'react';
import { PeopleContext, PersonContext } from '../hooks/usePerson.ts';

/** "Who sees it?" for an account or a bank: everyone, or only you, and what that means. */
export function WhoSeesPicker({
  label = 'Who sees it?',
  onlyMe,
  was = null,
  labelledAs = null,
  unlinksMortgage = false,
  onChange,
}: {
  label?: string;
  onlyMe: boolean;
  /** What it is now; null for one that isn't in the app yet. */
  was?: boolean | null;
  /** Someone else's name, when the account is marked as theirs. */
  labelledAs?: string | null;
  /** It is a home tied to its mortgage, or the mortgage of one. */
  unlinksMortgage?: boolean;
  onChange: (onlyMe: boolean) => void;
}) {
  const me = useContext(PersonContext);
  const people = useContext(PeopleContext);
  const others = people.filter((p) => p.id !== me?.id);
  const one = others.length === 1;
  const them = one ? others[0].name : 'the others';
  const startingThem = one ? them : 'The others';
  const sees = one ? 'sees' : 'see';
  const note = !onlyMe
    ? was && others.length > 0
      ? `When you save, ${them} ${sees} it with its whole history, also from while it was private.`
      : ''
    : was === false
      ? [
          labelledAs && `This is marked as ${labelledAs}’s. It will be marked as yours.`,
          `From today, only you see this account and its new transactions. ${startingThem} still ${sees} the earlier ones.`,
          'It stops counting in the budget, bills, alerts and net worth; past months don’t change.',
          unlinksMortgage && 'This also unlinks its mortgage.',
          others.length > 0 &&
            `${startingThem} ${one ? 'gets' : 'get'} an alert that you made an account private. It doesn’t name it, but ${one ? others[0].name : 'they'} will notice it’s gone from Accounts.`,
        ]
          .filter(Boolean)
          .join(' ')
      : 'Only you see it, so it isn’t in the budget, bills, alerts or net worth.';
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
      {/* Always there, or VoiceOver doesn't read what a tap puts in it. */}
      <p className="muted small" role="status">
        {note}
        {onlyMe &&
          me?.role === 'member' &&
          ` ${people[0].name} runs the server and could still look it up there, or set you a new passcode and sign in as you.`}
      </p>
    </>
  );
}
