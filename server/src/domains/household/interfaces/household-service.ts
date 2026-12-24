// Mine, yours and ours, for the people who share the app. HouseholdService
// (../household-service.ts) fills this.
import type { AccountRow } from '../../../db/types/account.ts';

export interface IHouseholdService {
  /**
   * Whose an account is: a person's id, or null for everyone's. Only a label: everyone sees it and
   * it counts the same. 404 for no such account, 400 for no such person.
   */
  setAccountPerson(accountId: string, personId: unknown): AccountRow;
}
