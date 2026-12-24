// Mine, yours and ours (issue #131): whose each account is.
import { badRequest, notFound } from '../../utils/http-errors.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { IReadonlyPersonStore } from '../../db/interfaces/person-store.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { IHouseholdService } from './interfaces/household-service.ts';

export class HouseholdService implements IHouseholdService {
  #accountStore: IAccountStore;
  #readonlyPersonStore: IReadonlyPersonStore;

  constructor({
    accountStore,
    readonlyPersonStore,
  }: {
    accountStore: IAccountStore;
    readonlyPersonStore: IReadonlyPersonStore;
  }) {
    this.#accountStore = accountStore;
    this.#readonlyPersonStore = readonlyPersonStore;
  }

  setAccountPerson(accountId: string, personId: unknown): AccountRow {
    if (!this.#accountStore.hasAccount(accountId)) throw notFound('No such account');
    if (personId !== null && (typeof personId !== 'number' || !this.#readonlyPersonStore.getPersonById(personId)))
      throw badRequest('person_id must be someone who uses the app, or null for everyone');
    this.#accountStore.setAccountPerson(accountId, personId);
    return this.#accountStore.getAccountById(accountId)!; // the account just changed
  }
}
