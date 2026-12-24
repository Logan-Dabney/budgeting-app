// Mine, yours and ours (issue #131): whose each account is, and which ones only one person sees.
import { HttpError, badRequest, notFound } from '../../utils/http-errors.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { IHomeValueStore } from '../../db/interfaces/home-value-store.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { IReadonlyPersonStore } from '../../db/interfaces/person-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { IMortgageService } from '../accounts/interfaces/mortgage-service.ts';
import type { IAlertService } from '../alerts/interfaces/alert-service.ts';
import type { IPushService } from '../alerts/interfaces/push-service.ts';
import type { RaisedAlert } from '../alerts/types/alert.ts';
import type { SignedInPerson } from '../auth/types/passkey.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';
import type { INetWorthService } from '../insights/interfaces/net-worth-service.ts';
import type { IHouseholdService } from './interfaces/household-service.ts';

export class HouseholdService implements IHouseholdService {
  #accountStore: IAccountStore;
  #linkStore: ILinkStore;
  #homeValueStore: IHomeValueStore;
  #readonlyPersonStore: IReadonlyPersonStore;
  #mortgageService: IMortgageService;
  #netWorthService: INetWorthService;
  #alertService: IAlertService;
  #pushService: IPushService;
  #transactionRunner: ITransactionRunner;
  #dateService: IReadonlyDateService;

  constructor({
    accountStore,
    linkStore,
    homeValueStore,
    readonlyPersonStore,
    mortgageService,
    netWorthService,
    alertService,
    pushService,
    transactionRunner,
    dateService,
  }: {
    accountStore: IAccountStore;
    linkStore: ILinkStore;
    homeValueStore: IHomeValueStore;
    readonlyPersonStore: IReadonlyPersonStore;
    mortgageService: IMortgageService;
    netWorthService: INetWorthService;
    alertService: IAlertService;
    pushService: IPushService;
    transactionRunner: ITransactionRunner;
    dateService: IReadonlyDateService;
  }) {
    this.#accountStore = accountStore;
    this.#linkStore = linkStore;
    this.#homeValueStore = homeValueStore;
    this.#readonlyPersonStore = readonlyPersonStore;
    this.#mortgageService = mortgageService;
    this.#netWorthService = netWorthService;
    this.#alertService = alertService;
    this.#pushService = pushService;
    this.#transactionRunner = transactionRunner;
    this.#dateService = dateService;
  }

  setAccountPerson(accountId: string, personId: unknown): AccountRow {
    const account = this.#getAccount(accountId);
    if (personId !== null && (typeof personId !== 'number' || !this.#readonlyPersonStore.getPersonById(personId)))
      throw badRequest('person_id must be someone who uses the app, or null for everyone');
    if (account.private_from !== null && personId !== account.person_id)
      throw badRequest('A private account is always yours. Let everyone see it first');
    this.#accountStore.setAccountPerson(accountId, personId);
    return this.#getAccount(accountId);
  }

  isPrivateAccount(accountId: string): boolean {
    return Boolean(this.#accountStore.getAccountById(accountId)?.private_from);
  }

  checkOnlyMe(value: unknown): boolean {
    if (value === undefined || value === false) return false;
    if (value !== true) throw badRequest('only_me must be true or false');
    if (this.#readonlyPersonStore.getPeopleOwnerFirst().length < 2)
      throw badRequest('Nobody else uses the app yet, so there is nobody to keep it from');
    return true;
  }

  async setAccountPrivate(accountId: string, person: SignedInPerson, isPrivate: unknown): Promise<AccountRow> {
    const account = this.#getAccount(accountId);
    if (typeof isPrivate !== 'boolean') throw badRequest('private must be true or false');
    // The sample data's accounts were added by nobody, so they are the owner's.
    const adder =
      (account.added_by !== null && this.#readonlyPersonStore.getPersonById(account.added_by)) ||
      this.#readonlyPersonStore.getOwner();
    if (adder.id !== person.id)
      throw new HttpError(403, `${adder.name} added this account, so only ${adder.name} can say who sees it.`);
    if (isPrivate === (account.private_from !== null)) return account;
    if (isPrivate) this.checkOnlyMe(true);
    const raised = this.#transactionRunner.runInTransaction(() => {
      if (isPrivate) this.#accountStore.setAccountPrivate(accountId, person.id, this.#dateService.getToday());
      else this.#accountStore.shareAccount(accountId);
      // A home and its mortgage are seen together or not tied at all.
      this.#homeValueStore.clearMortgageOfHome(accountId);
      this.#linkStore.matchNewAccountsToOld(account.item_id);
      this.#mortgageService.updateManualMortgages();
      this.#netWorthService.recordNetWorth(this.#dateService.getToday());
      return isPrivate ? this.#tellOthers(person) : [];
    });
    await this.#pushService.sendAlerts(raised);
    return this.#getAccount(accountId);
  }

  // The numbers change for everyone, so the others hear why. Not which account, also not in the key.
  #tellOthers({ id, name }: SignedInPerson): RaisedAlert[] {
    const at = this.#dateService.getNow().getTime();
    return this.#alertService.addAlerts(
      this.#readonlyPersonStore
        .getPeopleOwnerFirst()
        .filter((other) => other.id !== id)
        .map((other) => ({
          key: `private:${id}:${other.id}:${at}`,
          kind: 'private' as const,
          title: `${name} made an account private`,
          body: `From today only ${name} sees it, and it no longer counts in the budget or in net worth. What came before stays as it was.`,
          person_id: other.id,
        })),
    );
  }

  #getAccount(accountId: string): AccountRow {
    const account = this.#accountStore.getAccountById(accountId);
    if (!account) throw notFound('No such account');
    return account;
  }
}
