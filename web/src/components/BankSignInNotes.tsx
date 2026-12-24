import type { Item } from '../types/accounts.ts';
import { relativeDay } from '../utils/dates.ts';

/** At the top of Budget: each bank that sends nothing new until someone signs in to it again. */
export function BankSignInNotes({ items }: { items: Item[] }) {
  return items
    .filter((item) => item.needs_sign_in)
    .map((item) => (
      <p key={item.item_id} className="note error sign-in-note">
        <span>
          {item.institution_name || 'A bank'} needs you to sign in again.{' '}
          {item.last_synced_at ? `It last updated ${relativeDay(item.last_synced_at)}.` : 'Nothing has come in yet.'}
        </span>
        <a
          className="link"
          href={`#/settings/accounts?from=budget&bank=${encodeURIComponent(item.item_id)}`}
          aria-label={`Sign in again to ${item.institution_name || 'this bank'}`}
        >
          Sign in again
        </a>
      </p>
    ));
}
