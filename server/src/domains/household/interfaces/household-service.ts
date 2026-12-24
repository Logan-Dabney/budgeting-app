// Mine, yours and ours, for the people who share the app. HouseholdService
// (../household-service.ts) fills this.
import type { SignedInPerson } from '../../auth/types/passkey.ts';
import type { AccountRow } from '../../../db/types/account.ts';

export interface IHouseholdService {
  /**
   * Whose an account is: a person's id, or null for everyone's. Only a label: everyone sees it and
   * it counts the same. 404 for no such account, 400 for no such person or for a private account.
   */
  setAccountPerson(accountId: string, personId: unknown): AccountRow;
  /**
   * Whether only one person sees an account, from today on: what everyone already saw stays shared, and it counts in
   * no shared number any more. Taking that back shares all of it. Only who added it may (403), and only when
   * someone else uses the app (400). The others get an alert that doesn't name it.
   */
  setAccountPrivate(accountId: string, person: SignedInPerson, isPrivate: unknown): Promise<AccountRow>;
  /** Whether only one person sees it; false for no such account. */
  isPrivateAccount(accountId: string): boolean;
  /**
   * A member may remove their own private account when nobody else ever saw anything of it: 403 when everyone still
   * sees some of its transactions, or past months would change. The owner always may.
   */
  checkMayRemovePrivateAccount(accountId: string, person: SignedInPerson): void;
  /** `only_me` from the app, for accounts about to be added: false when left out, 400 when there is nobody else. */
  checkOnlyMe(value: unknown): boolean;
}
