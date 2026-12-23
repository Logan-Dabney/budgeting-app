// A pending charge posts under a new id. Everything you set on it moves to the posted one: receipts,
// your note, name and hidden, category, tax tag, split and fund. Plaid says which charge replaced
// which; for SimpleFIN, domains/accounts/simplefin-sync-service.ts works it out.
import { IMPORT_MATCH_DAYS } from '../../config/constants.ts';
import type { IPaybackStore } from '../../db/interfaces/payback-store.ts';
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { ImportedTwinQuery } from '../../db/types/transaction.ts';
import type { IFundService } from '../funds/interfaces/fund-service.ts';
import type { IPendingChargeService } from './interfaces/pending-charge-service.ts';
import type { IReceiptService } from './interfaces/receipt-service.ts';
import type { ISplitService } from './interfaces/split-service.ts';

export class PendingChargeService implements IPendingChargeService {
  #transactionStore: ITransactionStore;
  #paybackStore: IPaybackStore;
  #receiptService: IReceiptService;
  #splitService: ISplitService;
  #fundService: IFundService;

  constructor({
    transactionStore,
    paybackStore,
    receiptService,
    splitService,
    fundService,
  }: {
    transactionStore: ITransactionStore;
    paybackStore: IPaybackStore;
    receiptService: IReceiptService;
    splitService: ISplitService;
    fundService: IFundService;
  }) {
    this.#transactionStore = transactionStore;
    this.#paybackStore = paybackStore;
    this.#receiptService = receiptService;
    this.#splitService = splitService;
    this.#fundService = fundService;
  }

  movePicksToPosted(added: { transaction_id: string; pending_transaction_id?: string | null }[]): void {
    this.#receiptService.carryReceiptsToPosted(added);
    for (const t of added) {
      if (!t.pending_transaction_id || t.pending_transaction_id === t.transaction_id) continue;
      this.#transactionStore.copyDetailsToPosted(t.pending_transaction_id, t.transaction_id);
    }
    this.#splitService.carryOverSplits(added);
    this.#fundService.carryFundsToPosted(added);
  }

  replaceImportedTwins(added: ImportedTwinQuery[]): void {
    // One at a time, so two purchases of the same amount take the place of two imported ones.
    for (const t of added) {
      const importedId = this.#transactionStore.getImportedTwinId(t, IMPORT_MATCH_DAYS);
      if (!importedId) continue;
      this.#splitService.carryOverSplits([{ transaction_id: t.transaction_id, pending_transaction_id: importedId }]);
      this.#paybackStore.movePaybacksToTransaction(importedId, t.transaction_id);
      this.#transactionStore.deleteTransaction(importedId);
    }
  }
}
