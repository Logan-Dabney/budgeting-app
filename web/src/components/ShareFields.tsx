import { useState } from 'react';
import type { CostShare, SharedBalance } from '../../../shared/types/shared-costs.ts';
import type { ShareBody } from '../api/shared.ts';
import { centsToText, fmt, keepAmountChars, toCents } from '../utils/format.ts';

/** What is picked: who with, and how much of it is the part of who didn't pay. */
export interface SharePick {
  personId: number;
  part: 'no' | 'usual' | 'all' | 'other';
  /** The amount typed under Other. */
  text: string;
}

/** Who paid a charge and what there is to share of it, seen by who is signed in. */
export interface ShareableCharge {
  paidBy: number;
  myId: number;
  /** The household's part of it: without what someone outside it owes you. Negative for a refund. */
  amount: number;
}

const wasPaidByMe = (charge: ShareableCharge) => charge.paidBy === charge.myId;
const personOf = (pick: SharePick, people: SharedBalance[]) =>
  people.find((p) => p.person_id === pick.personId) ?? people[0];

/** The part of who didn't pay when you split it the usual way, in percent. */
const usualPercent = (charge: ShareableCharge, person: SharedBalance) =>
  wasPaidByMe(charge) ? person.their_percent : 100 - person.their_percent;

/** Who a charge can be shared with: with who paid it, when that wasn't you. */
export const peopleToShareWith = (charge: ShareableCharge, people: SharedBalance[]) =>
  wasPaidByMe(charge) ? people : people.filter((p) => p.person_id === charge.paidBy);

/** How the sheet opens: as it is shared now. */
export function startPick(charge: ShareableCharge, share: CostShare | null, people: SharedBalance[]): SharePick {
  const other = share && (share.paid_by === charge.myId ? share.owed_by : share.paid_by);
  const person = people.find((p) => p.person_id === other) ?? people[0];
  const pick = { personId: person.person_id, text: '' };
  if (!share) return { ...pick, part: 'no' };
  if (share.percent === usualPercent(charge, person)) return { ...pick, part: 'usual' };
  if (share.percent === 100) return { ...pick, part: 'all' };
  return { ...pick, part: 'other', text: centsToText(Math.abs(toCents(share.amount))) };
}

/** What Save sends for it. */
export function shareBody(pick: SharePick, charge: ShareableCharge, people: SharedBalance[]): ShareBody {
  const person = personOf(pick, people);
  const person_id = person.person_id;
  if (pick.part === 'no') return { person_id: null };
  if (pick.part === 'other') return { person_id, amount: toCents(pick.text) / 100 };
  return { person_id, percent: pick.part === 'all' ? 100 : usualPercent(charge, person) };
}

/** Why it can't be saved, or null. */
export function shareProblem(pick: SharePick, charge: ShareableCharge): string | null {
  if (pick.part !== 'other') return null;
  const most = Math.abs(charge.amount);
  if (!(toCents(pick.text) > 0)) return 'Enter an amount.';
  return toCents(pick.text) > toCents(most) ? `At most ${fmt(most)}.` : null;
}

/** Under "Share with Sam" in a charge's sheet: how much of it is whose. The sheet's Save saves it. */
export function ShareFields({
  charge,
  people,
  pick,
  fromPrivate = false,
  onChange,
}: {
  charge: ShareableCharge;
  /** Who it can be shared with (peopleToShareWith). */
  people: SharedBalance[];
  pick: SharePick;
  /** Paid from a private account: others see the charge only while it is shared, so only its owner can stop that. */
  fromPrivate?: boolean;
  onChange: (pick: SharePick) => void;
}) {
  // Tapping Other goes on to its amount; a sheet that opens on one doesn't.
  const [focusAmount, setFocusAmount] = useState(false);
  const person = personOf(pick, people);
  const mine = wasPaidByMe(charge);
  const usual = usualPercent(charge, person);
  const problem = shareProblem(pick, charge);
  // As the server works it out: an odd cent stays with who paid.
  const all = Math.abs(toCents(charge.amount));
  const owed =
    pick.part === 'no'
      ? 0
      : pick.part === 'other'
        ? toCents(pick.text)
        : Math.floor((all * (pick.part === 'all' ? 100 : usual)) / 100);
  const refund = charge.amount < 0;
  const options: { part: SharePick['part']; label: string }[] = [
    ...(fromPrivate && !mine ? [] : [{ part: 'no' as const, label: 'No' }]),
    { part: 'usual', label: usual === 50 ? 'Half' : `${usual}%` },
    { part: 'all', label: 'All' },
    { part: 'other', label: 'Other' },
  ];
  return (
    <div className="share-box">
      <p className="muted small">
        {mine ? 'You' : person.name} {refund ? 'got this back' : 'paid'}. How much of it is{' '}
        {mine ? `${person.name}’s` : 'yours'}?
      </p>
      {fromPrivate && (
        <p className="muted small">
          {mine
            ? 'It’s from an account only you see. While it is shared, everyone sees this one charge, with its note and photos, and it counts in the budget.'
            : `It’s from ${person.name}’s private account, so only ${person.name} can stop sharing it.`}
        </p>
      )}
      {people.length > 1 && (
        <select
          aria-label="Share with"
          value={person.person_id}
          onChange={(e) => onChange({ ...pick, personId: Number(e.target.value) })}
        >
          {people.map((p) => (
            <option key={p.person_id} value={p.person_id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
      <div
        className="segmented wide"
        role="radiogroup"
        aria-label={mine ? `How much of it is ${person.name}’s` : 'How much of it is yours'}
      >
        {options.map((o) => (
          <button
            key={o.part}
            type="button"
            role="radio"
            className={o.part === pick.part ? 'on' : ''}
            aria-checked={o.part === pick.part}
            onClick={() => {
              setFocusAmount(true);
              onChange({ ...pick, part: o.part });
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
      {pick.part === 'other' && (
        <>
          <label htmlFor="share-amount">{mine ? `${person.name}’s part` : 'Your part'}</label>
          <div className="money-input">
            <span aria-hidden="true">$</span>
            <input
              id="share-amount"
              autoFocus={focusAmount}
              inputMode="decimal"
              value={pick.text}
              onChange={(e) => onChange({ ...pick, text: keepAmountChars(e.target.value) })}
            />
          </div>
          {problem && <p className="field-error">{problem}</p>}
        </>
      )}
      {pick.part !== 'no' && !problem && (
        <dl className="share-parts">
          <div>
            <dt>
              {refund ? 'Comes off what ' : ''}
              {mine ? `${person.name} owes you` : refund ? `you owe ${person.name}` : `You owe ${person.name}`}
            </dt>
            <dd>{fmt(owed / 100)}</dd>
          </div>
          <div>
            <dt>{mine ? 'Your part' : `${person.name}’s part`}</dt>
            <dd>{fmt((all - owed) / 100)}</dd>
          </div>
        </dl>
      )}
    </div>
  );
}
