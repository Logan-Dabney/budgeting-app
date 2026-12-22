// A pending charge posts under a new id. Everything you set on it moves to the posted one: receipts,
// your note, name and hidden, category, tax tag, split and fund. Plaid says which charge replaced
// which; for SimpleFIN, domains/accounts/simplefin-sync-service.ts works it out.
import type { ITransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { ITaxTagStore } from '../../db/interfaces/tax-tag-store.ts';
import type { IFundService } from '../funds/interfaces/fund-service.ts';
import type { IPendingChargeService } from './interfaces/pending-charge-service.ts';
import type { IReceiptService } from './interfaces/receipt-service.ts';
import type { ISplitService } from './interfaces/split-service.ts';

export class PendingChargeService implements IPendingChargeService {
  #transactionStore: ITransactionStore;
  #taxTagStore: ITaxTagStore;
  #receiptService: IReceiptService;
  #splitService: ISplitService;
  #fundService: IFundService;

  constructor({
    transactionStore,
    taxTagStore,
    receiptService,
    splitService,
    fundService,
  }: {
    transactionStore: ITransactionStore;
    taxTagStore: ITaxTagStore;
    receiptService: IReceiptService;
    splitService: ISplitService;
    fundService: IFundService;
  }) {
    this.#transactionStore = transactionStore;
    this.#taxTagStore = taxTagStore;
    this.#receiptService = receiptService;
    this.#splitService = splitService;
    this.#fundService = fundService;
  }

  movePicksToPosted(added: { transaction_id: string; pending_transaction_id?: string | null }[]): void {
    this.#receiptService.carryReceiptsToPosted(added);
    for (const t of added) {
      if (!t.pending_transaction_id || t.pending_transaction_id === t.transaction_id) continue;
      this.#transactionStore.copyDetailsToPosted(t.pending_transaction_id, t.transaction_id);
      this.#taxTagStore.copyTaxTagToPosted(t.pending_transaction_id, t.transaction_id);
    }
    this.#splitService.carryOverSplits(added);
    this.#fundService.carryFundsToPosted(added);
  }
}
