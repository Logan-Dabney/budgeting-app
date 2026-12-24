// Mine, yours and ours (issue #131): whose each account is, and which ones only one person sees.
import { HttpError, badRequest, notFound } from '../../utils/http-errors.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { IHomeValueStore } from '../../db/interfaces/home-value-store.ts';
import type { IInvestmentActivityStore } from '../../db/interfaces/investment-activity-store.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { IReadonlyPaybackStore } from '../../db/interfaces/payback-store.ts';
import type { IReadonlyPersonStore } from '../../db/interfaces/person-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { IMortgageService } from '../accounts/interfaces/mortgage-service.ts';
import type { IAlertService } from '../alerts/interfaces/alert-service.ts';
import type { IPendingChargeService } from '../transactions/interfaces/pending-charge-service.ts';
import type { IPushService } from '../alerts/interfaces/push-service.ts';
import type { RaisedAlert } from '../alerts/types/alert.ts';
import type { Person } from '../../../../shared/types/people.ts';
import type { SignedInPerson } from '../auth/types/passkey.ts';
import type { IReadonlyDateService } from '../dates/interfaces/date-service.ts';
import type { INetWorthService } from '../insights/interfaces/net-worth-service.ts';
import type { IHouseholdService } from './interfaces/household-service.ts';

export class HouseholdService implements IHouseholdService {
  #accountStore: IAccountStore;
  #transactionStore: ITransactionStore;
  #investmentActivityStore: IInvestmentActivityStore;
  #readonlyPaybackStore: IReadonlyPaybackStore;
  #linkStore: ILinkStore;
  #homeValueStore: IHomeValueStore;
  #readonlyPersonStore: IReadonlyPersonStore;
  #mortgageService: IMortgageService;
  #netWorthService: INetWorthService;
  #alertService: IAlertService;
  #pendingChargeService: IPendingChargeService;
  #pushService: IPushService;
  #transactionRunner: ITransactionRunner;
  #dateService: IReadonlyDateService;

  constructor({
    accountStore,
    transactionStore,
    investmentActivityStore,
    readonlyPaybackStore,
    linkStore,
    homeValueStore,
    readonlyPersonStore,
    mortgageService,
    netWorthService,
    alertService,
    pendingChargeService,
    pushService,
    transactionRunner,
    dateService,
  }: {
    accountStore: IAccountStore;
    transactionStore: ITransactionStore;
    investmentActivityStore: IInvestmentActivityStore;
    readonlyPaybackStore: IReadonlyPaybackStore;
    linkStore: ILinkStore;
    homeValueStore: IHomeValueStore;
    readonlyPersonStore: IReadonlyPersonStore;
    mortgageService: IMortgageService;
    netWorthService: INetWorthService;
    alertService: IAlertService;
    pendingChargeService: IPendingChargeService;
    pushService: IPushService;
    transactionRunner: ITransactionRunner;
    dateService: IReadonlyDateService;
  }) {
    this.#accountStore = accountStore;
    this.#transactionStore = transactionStore;
    this.#investmentActivityStore = investmentActivityStore;
    this.#readonlyPaybackStore = readonlyPaybackStore;
    this.#linkStore = linkStore;
    this.#homeValueStore = homeValueStore;
    this.#readonlyPersonStore = readonlyPersonStore;
    this.#mortgageService = mortgageService;
    this.#netWorthService = netWorthService;
    this.#alertService = alertService;
    this.#pendingChargeService = pendingChargeService;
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
      const from = isPrivate ? this.#dateService.getToday() : null;
      if (from) this.#accountStore.setAccountPrivate(accountId, person.id, from);
      else {
        const held = this.#transactionStore.getTransactionsHeldFromTwins(accountId);
        this.#accountStore.shareAccount(accountId);
        // A bank's copy of an imported charge that waited while only one of the two was everyone's to see.
        this.#pendingChargeService.replaceImportedTwins(held);
      }
      this.#transactionStore.setStaysShared(accountId, from);
      this.#investmentActivityStore.setStaysShared(accountId, from);
      // Refused, and undone: the money would count twice.
      if (!from && this.#readonlyPaybackStore.hasPaybackSeenInPart())
        throw badRequest(
          'A payment and the charge it pays back are in two accounts only you see. Unlink them first, under Owed to you, and link them again once both are shared',
        );
      // A home and its mortgage are seen together or not tied at all.
      this.#homeValueStore.clearMortgageOfHome(accountId);
      this.#linkStore.matchNewAccountsToOld(account.item_id);
      this.#mortgageService.updateManualMortgages();
      this.#netWorthService.recordNetWorth(this.#dateService.getToday());
      if (from) return this.#tellOthers(person, from);
      this.#takeBackAlerts(person, account.private_from!); // it was private
      return [];
    });
    await this.#pushService.sendAlerts(raised);
    return this.#getAccount(accountId);
  }

  // The numbers change for everyone, so the others hear why, once a day. Not which account.
  #tellOthers(person: SignedInPerson, date: string): RaisedAlert[] {
    const { name } = person;
    return this.#alertService.addAlerts(
      this.#getOthers(person).map((other) => ({
        key: getPrivateAlertKey(person, other, date),
        kind: 'private' as const,
        title: `${name} made an account private`,
        body: `Only ${name} sees its new transactions from today. It no longer counts in the budget or net worth. You still see the earlier ones.`,
        person_id: other.id,
      })),
    );
  }

  // Everyone sees the account again. The alert stays while another one from that day is private.
  #takeBackAlerts(person: SignedInPerson, date: string): void {
    if (this.#accountStore.getPrivateAccountsOf(person.id).some((a) => a.private_from === date)) return;
    this.#alertService.removeAlerts(this.#getOthers(person).map((other) => getPrivateAlertKey(person, other, date)));
  }

  #getOthers({ id }: SignedInPerson): Person[] {
    return this.#readonlyPersonStore.getPeopleOwnerFirst().filter((other) => other.id !== id);
  }

  #getAccount(accountId: string): AccountRow {
    const account = this.#accountStore.getAccountById(accountId);
    if (!account) throw notFound('No such account');
    return account;
  }
}

const getPrivateAlertKey = (person: SignedInPerson, other: Person, date: string): string =>
  `private:${person.id}:${other.id}:${date}`;
