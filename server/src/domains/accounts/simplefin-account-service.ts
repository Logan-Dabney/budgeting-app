// What the owner decides about SimpleFIN accounts: SimpleFIN doesn't say whether one is checking, a
// card or a loan, so the app guesses once (simplefin-helpers.ts) and this changes it.
import { SIMPLEFIN_ACCOUNT_KINDS } from '../../config/constants.ts';
import { HttpError, badRequest, notFound } from '../../utils/http-errors.ts';
import { hasOwnKey } from '../../utils/values.ts';
import { isDebt } from './manual-account-service.ts';
import { bankKey, keepsTransactions, makeSimplefinId } from './simplefin-helpers.ts';
import type { HeldAccount, SimplefinKindOption } from '../../../../shared/types/simplefin.ts';
import type { AccountRow } from '../../db/types/account.ts';
import type { SimplefinHeldAccountRow } from '../../db/types/simplefin-held-account.ts';
import type { ISharedCostService } from '../household/interfaces/shared-cost-service.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { ISimplefinMovedTransactionStore } from '../../db/interfaces/simplefin-moved-transaction-store.ts';
import type { ISimplefinHeldAccountStore } from '../../db/interfaces/simplefin-held-account-store.ts';
import type { INetWorthService } from '../insights/interfaces/net-worth-service.ts';
import type { IFormerAccountService } from './interfaces/former-account-service.ts';
import type { ISyncService } from './interfaces/sync-service.ts';
import type { SyncResult } from './types/sync.ts';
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
  #simplefinHeldAccountStore: ISimplefinHeldAccountStore;
  #simplefinMovedTransactionStore: ISimplefinMovedTransactionStore;
  #linkStore: ILinkStore;
  #transactionStore: ITransactionStore;
  #syncService: ISyncService;
  #netWorthService: INetWorthService;
  #sharedCostService: ISharedCostService;
  #formerAccountService: IFormerAccountService;
  #transactionRunner: ITransactionRunner;

  constructor({
    accountStore,
    simplefinAccountStore,
    simplefinHeldAccountStore,
    simplefinMovedTransactionStore,
    linkStore,
    transactionStore,
    syncService,
    netWorthService,
    sharedCostService,
    formerAccountService,
    transactionRunner,
  }: {
    accountStore: IAccountStore;
    simplefinAccountStore: ISimplefinAccountStore;
    simplefinHeldAccountStore: ISimplefinHeldAccountStore;
    simplefinMovedTransactionStore: ISimplefinMovedTransactionStore;
    linkStore: ILinkStore;
    transactionStore: ITransactionStore;
    syncService: ISyncService;
    netWorthService: INetWorthService;
    sharedCostService: ISharedCostService;
    formerAccountService: IFormerAccountService;
    transactionRunner: ITransactionRunner;
  }) {
    this.#accountStore = accountStore;
    this.#simplefinAccountStore = simplefinAccountStore;
    this.#simplefinHeldAccountStore = simplefinHeldAccountStore;
    this.#simplefinMovedTransactionStore = simplefinMovedTransactionStore;
    this.#linkStore = linkStore;
    this.#transactionStore = transactionStore;
    this.#syncService = syncService;
    this.#netWorthService = netWorthService;
    this.#sharedCostService = sharedCostService;
    this.#formerAccountService = formerAccountService;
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
        this.#sharedCostService.fitSharesToCharges();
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

  getAccountKinds(): SimplefinKindOption[] {
    return Object.entries(SIMPLEFIN_ACCOUNT_KINDS).map(([id, kind]) => ({ id, ...kind }));
  }

  // Whoever linked SimpleFIN: a waiting account may be one of their private ones.
  #isLinkedBy(itemId: string, personId: number): boolean {
    return this.#linkStore.getLinkById(itemId)?.linked_by === personId;
  }

  getHeldAccounts(personId: number): HeldAccount[] {
    return this.#simplefinHeldAccountStore
      .getHeldAccounts()
      .filter((held) => !held.answer && this.#isLinkedBy(held.item_id, personId))
      .map((held) => ({
        held_id: held.held_id,
        name: held.name,
        institution_name: held.institution_name,
        balance: held.balance,
        choices: this.#getChoices(held).map((a) => ({
          account_id: a.account_id,
          name: a.name,
          type: a.type,
          balance_current: a.balance_current,
        })),
      }));
  }

  // The accounts a waiting one can be, at the same bank: those not sent any more or failing, and one
  // of the same name, which may work again. With none of these, any. One that works under new ids
  // is offered only when no other fits.
  #getChoices(held: SimplefinHeldAccountRow): AccountRow[] {
    const moved = new Set(this.#simplefinHeldAccountStore.getHeldAccounts().map((h) => h.replaced_by));
    const atBank = this.#simplefinAccountStore.getSimplefinAccounts().flatMap((synced) => {
      const account = this.#accountStore.getAccountById(synced.account_id);
      if (!account || bankKey(account.institution_name) !== bankKey(held.institution_name)) return [];
      const stopped = !synced.in_last_answer || Boolean(synced.last_error);
      return [{ account, stopped, moved: !stopped && moved.has(account.account_id) }];
    });
    const sameName = atBank.filter((c) => c.account.name === held.name);
    const named = sameName.some((c) => !c.moved) ? sameName.filter((c) => !c.moved) : sameName;
    const lists = [atBank.filter((c) => c.stopped || named.includes(c)), atBank.filter((c) => !c.moved), atBank];
    return (lists.find((list) => list.length) ?? [])
      .map((c) => c.account)
      .sort((a, b) => Number(b.name === held.name) - Number(a.name === held.name) || a.name.localeCompare(b.name));
  }

  async answerHeldAccount(heldId: string, accountId: string | null, personId: number): Promise<SyncResult> {
    const itemId = this.#transactionRunner.runInTransaction(() => {
      const held = this.#simplefinHeldAccountStore.getHeldAccountById(heldId);
      if (!held || held.answer || !this.#isLinkedBy(held.item_id, personId))
        throw notFound("That account isn't waiting for an answer any more");
      if (accountId === null) {
        this.#simplefinHeldAccountStore.markHeldAccountNew(heldId);
        return held.item_id;
      }
      if (!this.#getChoices(held).some((a) => a.account_id === accountId)) {
        throw badRequest('Pick one of the accounts it can be');
      }
      const first = this.#simplefinAccountStore.getSimplefinAccountById(accountId)!; // one of the choices
      this.#simplefinHeldAccountStore.deleteHeldAccount(heldId);
      this.#simplefinAccountStore.rejoinSimplefinAccount({
        account_id: accountId,
        conn_id: held.conn_id,
        remote_id: held.remote_id,
      });
      this.#simplefinMovedTransactionStore.insertMovedTransactions(accountId);
      this.#simplefinHeldAccountStore.insertHeldAccount({
        ...held,
        held_id: makeSimplefinId(first.conn_id, first.remote_id),
        conn_id: first.conn_id,
        remote_id: first.remote_id,
        answer: 'replaced',
        replaced_by: accountId,
      });
      return held.item_id;
    });
    // Its balance and transactions come with a sync; if there can't be one now, with the next.
    return this.#syncService.syncConnection(this.#linkStore.getLinkById(itemId)!, 'link'); // it holds this account
  }

  removeMissingAccount(accountId: string, today: string): void {
    const synced = this.#simplefinAccountStore.getSimplefinAccountById(accountId);
    if (!synced) throw notFound('No such SimpleFIN account');
    if (!synced.missing_since) {
      throw new HttpError(
        409,
        'SimpleFIN still sends this account, so it would come back. Remove it at SimpleFIN first, then sync.',
      );
    }
    this.#transactionRunner.runInTransaction(() => {
      this.#formerAccountService.keepSharedHistory(this.#accountStore.getAccountById(accountId)!); // it has this id
      this.#accountStore.deleteAccount(accountId);
      // Money that paid someone back may have gone with it.
      this.#sharedCostService.fitSharesToCharges();
    });
    this.#netWorthService.recordNetWorth(today);
  }
}
