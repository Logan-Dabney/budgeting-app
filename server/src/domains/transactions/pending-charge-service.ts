// A pending charge posts under a new id. Everything you set on it moves to the posted one: receipts,
// your note, name and hidden, category, tax tag, split, fund and who owes you half of it. Plaid says which charge replaced
// which; for SimpleFIN, domains/accounts/simplefin-sync-service.ts works it out. The same moves from a
// transaction imported from a file to the bank's own copy of it.
import { IMPORT_MATCH_DAYS } from '../../config/constants.ts';
import type { IReadonlyAccountStore } from '../../db/interfaces/account-store.ts';
import type { IPaybackStore } from '../../db/interfaces/payback-store.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { ImportedTwinQuery } from '../../db/types/transaction.ts';
import type { IFundService } from '../funds/interfaces/fund-service.ts';
import type { IPendingChargeService } from './interfaces/pending-charge-service.ts';
import type { IPaybackService } from './interfaces/payback-service.ts';
import type { IReceiptService } from './interfaces/receipt-service.ts';
import type { ISplitService } from './interfaces/split-service.ts';
import type { ISharedCostService } from '../household/interfaces/shared-cost-service.ts';

export class PendingChargeService implements IPendingChargeService {
  #transactionStore: ITransactionStore;
  #paybackStore: IPaybackStore;
  #readonlyAccountStore: IReadonlyAccountStore;
  #receiptService: IReceiptService;
  #splitService: ISplitService;
  #paybackService: IPaybackService;
  #fundService: IFundService;
  #sharedCostService: ISharedCostService;

  constructor({
    transactionStore,
    paybackStore,
    readonlyAccountStore,
    receiptService,
    splitService,
    paybackService,
    fundService,
    sharedCostService,
  }: {
    transactionStore: ITransactionStore;
    paybackStore: IPaybackStore;
    readonlyAccountStore: IReadonlyAccountStore;
    receiptService: IReceiptService;
    splitService: ISplitService;
    paybackService: IPaybackService;
    fundService: IFundService;
    sharedCostService: ISharedCostService;
  }) {
    this.#transactionStore = transactionStore;
    this.#paybackStore = paybackStore;
    this.#readonlyAccountStore = readonlyAccountStore;
    this.#receiptService = receiptService;
    this.#splitService = splitService;
    this.#paybackService = paybackService;
    this.#fundService = fundService;
    this.#sharedCostService = sharedCostService;
  }

  movePicksToPosted(added: { transaction_id: string; pending_transaction_id?: string | null }[]): void {
    this.#receiptService.carryReceiptsToPosted(added);
    for (const t of added) {
      if (!t.pending_transaction_id || t.pending_transaction_id === t.transaction_id) continue;
      this.#transactionStore.copyDetailsToPosted(t.pending_transaction_id, t.transaction_id);
      this.#sharedCostService.moveShare(t.pending_transaction_id, t.transaction_id);
    }
    // First, because evening out a split keeps an owed part from going below what was paid on it.
    this.#paybackService.fitPaybacksToPayments();
    this.#splitService.carryOverSplits(added);
    this.#fundService.carryFundsToPosted(added);
    this.#sharedCostService.fitSharesToCharges();
  }

  replaceImportedTwins(added: ImportedTwinQuery[]): void {
    // One at a time, so two purchases of the same amount take the place of two imported ones. The ones
    // that match best first: what someone owes you moves along, and must not land on another purchase.
    // Oldest first, as the imported ones are taken, so two the bank dates later pair up in order.
    let left = added.toSorted((a, b) => a.date.localeCompare(b.date));
    for (const options of [
      { days: 0, sameName: true },
      { days: IMPORT_MATCH_DAYS, sameName: true },
      { days: IMPORT_MATCH_DAYS, sameName: false },
    ])
      left = left.filter((t) => !this.#replaceTwin(t, options));
  }

  removeTransactions(transactionIds: string[]): void {
    for (const id of transactionIds) {
      // A charge the bank takes back cost nobody anything. One that goes with its account keeps its share.
      this.#sharedCostService.dropShare(id);
      this.#transactionStore.deleteTransaction(id);
    }
    // Money that paid someone's part back can go this way too.
    this.#sharedCostService.fitSharesToCharges();
  }

  // False when no imported row matches.
  #replaceTwin(t: ImportedTwinQuery, options: { days: number; sameName: boolean }): boolean {
    const importedId = this.#transactionStore.getImportedTwinId(t, options);
    if (!importedId) return false;
    // It could be another purchase, which everyone would then see.
    if (
      !options.sameName &&
      this.#readonlyAccountStore.getAccountById(t.account_id)?.private_from &&
      this.#transactionStore.isSharedTransaction(importedId)
    )
      return false;
    const pair = [{ transaction_id: t.transaction_id, pending_transaction_id: importedId }];
    this.#receiptService.carryReceiptsToPosted(pair);
    const was = this.#transactionStore.getTransactionById(t.transaction_id);
    this.#transactionStore.copyDetailsToPosted(importedId, t.transaction_id);
    // Matched by amount and date alone, it could be another purchase: never stop counting
    // that, or say you checked it.
    if (!options.sameName) {
      this.#transactionStore.setTransactionHidden(t.transaction_id, Boolean(was?.hidden));
      this.#transactionStore.setCheckedCategory(t.transaction_id, was?.checked_category_id ?? null);
    }
    this.#fundService.carryFundsToPosted(pair);
    this.#splitService.moveSplitsToReplacement(importedId, t.transaction_id);
    this.#paybackStore.movePaybacksToTransaction(importedId, t.transaction_id);
    this.#sharedCostService.moveShare(importedId, t.transaction_id);
    this.#transactionStore.deleteTransaction(importedId);
    return true;
  }
}
