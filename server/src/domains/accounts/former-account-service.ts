// What stays of a private account once it is deleted: with whoever added it, or by hand (issue #131). Not when
// its bank is unlinked, which deletes its history like any other's.
import { randomUUID } from 'node:crypto';
import { PRIVATE_FROM_START } from '../../config/constants.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { IInvestmentActivityStore } from '../../db/interfaces/investment-activity-store.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { IReadonlyPersonStore } from '../../db/interfaces/person-store.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { IFormerAccountService } from './interfaces/former-account-service.ts';
import { MANUAL_ITEM_ID } from './manual-account-service.ts';

export class FormerAccountService implements IFormerAccountService {
  #accountStore: IAccountStore;
  #transactionStore: ITransactionStore;
  #investmentActivityStore: IInvestmentActivityStore;
  #linkStore: ILinkStore;
  #readonlyPersonStore: IReadonlyPersonStore;

  constructor({
    accountStore,
    transactionStore,
    investmentActivityStore,
    linkStore,
    readonlyPersonStore,
  }: {
    accountStore: IAccountStore;
    transactionStore: ITransactionStore;
    investmentActivityStore: IInvestmentActivityStore;
    linkStore: ILinkStore;
    readonlyPersonStore: IReadonlyPersonStore;
  }) {
    this.#accountStore = accountStore;
    this.#transactionStore = transactionStore;
    this.#investmentActivityStore = investmentActivityStore;
    this.#linkStore = linkStore;
    this.#readonlyPersonStore = readonlyPersonStore;
  }

  keepSharedHistory({ account_id: id, added_by: addedBy, private_from: from, type, subtype }: AccountRow): void {
    if (from === null) return;
    this.#transactionStore.keepSharedChargesOf(id);
    // Private from the start, it was never in net worth, so then only its transactions matter.
    if (from === PRIVATE_FROM_START && !this.#transactionStore.hasSharedTransactionsOf(id)) return;
    const person = addedBy === null ? undefined : this.#readonlyPersonStore.getPersonById(addedBy);
    const keptId = `manual-${randomUUID()}`;
    this.#linkStore.insertManualLinkIfMissing(MANUAL_ITEM_ID);
    this.#accountStore.insertManualAccount(keptId, MANUAL_ITEM_ID, {
      name: `${person?.name ?? 'Someone'}’s former account`,
      type,
      subtype,
      balance_current: 0,
      balance_available: null,
      interest_rate: null,
      min_payment: null,
      note: null,
      added_by: null,
      person_id: null,
      private_from: from,
    });
    this.#transactionStore.moveSharedTransactions(id, keptId);
    this.#investmentActivityStore.moveSharedActivity(id, keptId);
  }
}
