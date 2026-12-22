// What the owner decides about SimpleFIN accounts: SimpleFIN doesn't say whether one is checking, a
// card or a loan, so the app guesses once (simplefin-helpers.ts) and this changes it.
import { SIMPLEFIN_ACCOUNT_KINDS } from '../../config/constants.ts';
import { HttpError, badRequest, notFound } from '../../utils/http-errors.ts';
import { hasOwnKey } from '../../utils/values.ts';
import { isDebt } from './manual-account-service.ts';
import { keepsTransactions } from './simplefin-helpers.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { ISimplefinAccountStore } from '../../db/interfaces/simplefin-account-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { ISimplefinAccountService } from './interfaces/simplefin-account-service.ts';
import type { SimplefinAccountKind } from './types/simplefin.ts';

const isKind = (v: unknown): v is SimplefinAccountKind =>
  typeof v === 'string' && hasOwnKey(SIMPLEFIN_ACCOUNT_KINDS, v);

export class SimplefinAccountService implements ISimplefinAccountService {
  #accountStore: IAccountStore;
  #simplefinAccountStore: ISimplefinAccountStore;
  #transactionStore: ITransactionStore;
  #transactionRunner: ITransactionRunner;

  constructor({
    accountStore,
    simplefinAccountStore,
    transactionStore,
    transactionRunner,
  }: {
    accountStore: IAccountStore;
    simplefinAccountStore: ISimplefinAccountStore;
    transactionStore: ITransactionStore;
    transactionRunner: ITransactionRunner;
  }) {
    this.#accountStore = accountStore;
    this.#simplefinAccountStore = simplefinAccountStore;
    this.#transactionStore = transactionStore;
    this.#transactionRunner = transactionRunner;
  }

  setAccountKind(
    accountId: string,
    kind: unknown,
    { removeTransactions = false }: { removeTransactions?: boolean } = {},
  ): AccountRow {
    if (!isKind(kind)) {
      throw badRequest(`kind must be one of: ${Object.keys(SIMPLEFIN_ACCOUNT_KINDS).join(', ')}`);
    }
    return this.#transactionRunner.runInTransaction(() => {
      const account = this.#accountStore.getAccountById(accountId);
      const synced = this.#simplefinAccountStore.getSimplefinAccountById(accountId);
      if (!account || !synced) throw notFound('No such SimpleFIN account');
      const { type, subtype } = SIMPLEFIN_ACCOUNT_KINDS[kind];
      const next = { type, subtype };
      if (keepsTransactions(account) && !keepsTransactions(next)) {
        const count = this.#transactionStore.countSyncedTransactions(accountId);
        if (count && !removeTransactions) {
          throw new HttpError(
            409,
            `Only checking, savings and cards keep transactions. Changing this account removes the ${count} synced into it, with the notes, splits, tax tags and receipts on them.`,
          );
        }
        this.#transactionStore.deleteSyncedTransactions(accountId);
      }
      // What you owe is kept as a positive number, what you own as SimpleFIN sends it.
      const flip = isDebt(account) !== isDebt(next) && account.balance_current !== null;
      this.#accountStore.setAccountType(accountId, {
        ...next,
        balance_current: flip ? -account.balance_current! || 0 : account.balance_current,
        balance_available: type === 'depository' ? account.balance_available : null,
      });
      // The next sync brings in its transactions from the start, or forgets how far they were.
      if (keepsTransactions(account) !== keepsTransactions(next)) {
        this.#simplefinAccountStore.updateSimplefinAccount({ ...synced, synced_through: null, history_before: null });
      }
      return this.#accountStore.getAccountById(accountId)!; // the account just changed
    });
  }
}
