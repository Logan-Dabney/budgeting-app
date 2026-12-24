import { useContext } from 'react';
import { PeopleContext, PersonContext } from './usePerson.ts';

/** Whose an account can be: a person's id, or null for everyone's. */
export type Whose = {
  personId: number | null;
  label: string;
  /** The label in front of a word: "our accounts", "Sam’s accounts". */
  before: string;
};

/** "Ours", "Mine" and "Sam’s", in that order. None while one person uses the app: there is nothing to tell apart. */
export function useWhose(): Whose[] {
  const me = useContext(PersonContext);
  const people = useContext(PeopleContext);
  if (!me || people.length < 2) return [];
  return [
    { personId: null, label: 'Ours', before: 'our' },
    { personId: me.id, label: 'Mine', before: 'my' },
    ...people
      .filter((p) => p.id !== me.id)
      .map((p) => ({ personId: p.id, label: `${p.name}’s`, before: `${p.name}’s` })),
  ];
}

const OURS = 'ours';
/** The filter's value for a person's accounts, or for everyone's (null). */
export const toWhoseValue = (personId: number | null) => (personId === null ? OURS : String(personId));

/** Whether an account passes the filter's value ('' for all, 'ours', or a person's id). */
export const isWhose = (value: string, personId: number | null | undefined): boolean =>
  !value || toWhoseValue(personId ?? null) === value;

/**
 * The value in the address, or '' when it isn't one to pick now (someone who was removed, or one
 * person alone), so nothing is left out with no way to see why.
 */
export function useWhoseFilter(params: URLSearchParams): { whose: string; whoseWord: string } {
  const value = params.get('whose') ?? '';
  const option = useWhose().find((o) => toWhoseValue(o.personId) === value);
  return option ? { whose: value, whoseWord: option.before } : { whose: '', whoseWord: '' };
}
