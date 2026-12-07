// Split transactions: one charge counted across several categories (a Target
// run that's part groceries, part household, part a gift). The parts always
// add up to the transaction's amount. Everything that counts spending by
// category reads the transaction_lines view (see db/schema.ts), which turns a split
// transaction into one row per part. One transaction's parts are read straight from the
// transactions report (getSplitPartsInOrder).
import { isTaxTag } from '../taxes/taxes.ts';
import { buildLegacyFundService } from '../funds/fund-service.ts';
import { HttpError } from '../../utils/http-errors.ts';
import type { Data } from '../../db/index.ts';
import type { ITransactionSplitStore } from '../../db/interfaces/transaction-split-store.ts';
import type { IReadonlyTransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IReadonlyTransactionReport } from '../../db/interfaces/transaction-report.ts';
import type { IReadonlyCategoryStore } from '../../db/interfaces/category-store.ts';
import type { SplitPart } from '../../db/types/transaction-report.ts';
import type { IReadonlyFundService } from '../funds/interfaces/fund-service.ts';
import type { ISplitService } from './interfaces/split-service.ts';

const cents = (n) => Math.round(Number(n) * 100);
const fromCents = (c) => c / 100;
const badRequest = (message) => new HttpError(400, message);

// Rows from transaction_lines back to one row per transaction (the parts of a
// split added up), for anything about the purchase rather than the category.
export function wholeTransactions(lines) {
  const byId = new Map();
  for (const t of lines) {
    const seen = byId.get(t.transaction_id);
    if (seen) seen.amount = fromCents(cents(seen.amount) + cents(t.amount));
    else byId.set(t.transaction_id, { ...t });
  }
  return [...byId.values()];
}

export class SplitService implements ISplitService {
  #transactionSplitStore: ITransactionSplitStore;
  #readonlyTransactionStore: IReadonlyTransactionStore;
  #transactionReport: IReadonlyTransactionReport;
  #readonlyCategoryStore: IReadonlyCategoryStore;
  #fundService: IReadonlyFundService;

  constructor({
    transactionSplitStore,
    readonlyTransactionStore,
    transactionReport,
    readonlyCategoryStore,
    fundService,
  }: {
    transactionSplitStore: ITransactionSplitStore;
    readonlyTransactionStore: IReadonlyTransactionStore;
    transactionReport: IReadonlyTransactionReport;
    readonlyCategoryStore: IReadonlyCategoryStore;
    fundService: IReadonlyFundService;
  }) {
    this.#transactionSplitStore = transactionSplitStore;
    this.#readonlyTransactionStore = readonlyTransactionStore;
    this.#transactionReport = transactionReport;
    this.#readonlyCategoryStore = readonlyCategoryStore;
    this.#fundService = fundService;
  }

  /** Parts for many transactions at once: Map of transaction_id -> parts. */
  getSplitsOfTransactions(transactionIds: string[]): Map<string, SplitPart[]> {
    const out = new Map();
    if (!transactionIds.length) return out;
    const rows = this.#transactionReport.getSplitPartsOfTransactionsInOrder(transactionIds);
    for (const { transaction_id: id, ...part } of rows) {
      if (!out.has(id)) out.set(id, []);
      out.get(id).push(part);
    }
    return out;
  }

  /**
   * Split a transaction. parts: [{ category_id, amount, note?, tax_tag?, fund_id? }], at
   * least two, amounts with the transaction's sign that add up to its amount to
   * the cent. Replaces any earlier split. An empty list removes the split.
   */
  saveSplits(transactionId, parts) {
    const splits = this.#transactionSplitStore;
    const txn = this.#readonlyTransactionStore.getTransactionById(transactionId);
    if (!txn) throw new HttpError(404, 'Not found');
    if (!Array.isArray(parts)) throw badRequest('splits must be a list');
    if (parts.length === 0) {
      splits.deleteSplitsOfTransaction(transactionId);
      return [];
    }
    if (parts.length < 2) throw badRequest('A split needs at least two parts');
    if (parts.length > 20) throw badRequest('A split can have at most 20 parts');
    const categories = this.#readonlyCategoryStore;
    const clean = parts.map((p) => {
      const amount = Number(p?.amount);
      if (!Number.isFinite(amount) || cents(amount) === 0) throw badRequest('Every part needs an amount');
      if (!categories.hasCategory(Number(p.category_id))) throw badRequest('Every part needs a category');
      const tag = p.tax_tag ?? null;
      if (tag !== null && tag !== 'none' && !isTaxTag(tag)) throw badRequest('Unknown tax tag');
      const note = p.note == null ? null : String(p.note).trim().slice(0, 200) || null;
      return {
        category_id: Number(p.category_id),
        amount: cents(amount),
        note,
        tax_tag: tag,
        fund_id: this.#fundService.checkFundId(p.fund_id),
      };
    });
    const total = clean.reduce((s, p) => s + p.amount, 0);
    if (total !== cents(txn.amount)) {
      const diff = fromCents(cents(txn.amount) - total);
      throw badRequest(
        `The parts add up to $${fromCents(total).toFixed(2)}, not $${Math.abs(txn.amount).toFixed(2)}` +
          ` (${diff > 0 ? `$${diff.toFixed(2)} left` : `$${(-diff).toFixed(2)} too much`})`,
      );
    }
    splits.deleteSplitsOfTransaction(transactionId);
    clean.forEach((p, i) =>
      splits.insertSplit({
        transaction_id: transactionId,
        category_id: p.category_id,
        amount: fromCents(p.amount),
        note: p.note,
        tax_tag: p.tax_tag,
        fund_id: p.fund_id,
        sort_order: i,
      }),
    );
    return this.#transactionReport.getSplitPartsInOrder(transactionId);
  }

  /** Tag one part for the tax helper: a tag id, 'none', or null to use the transaction's tag. */
  setSplitTaxTag(transactionId, splitId, tag): void {
    if (tag !== null && tag !== undefined && tag !== '' && tag !== 'none' && !isTaxTag(tag))
      throw badRequest('Unknown tax tag');
    const changes = this.#transactionSplitStore.setSplitTaxTag(transactionId, Number(splitId), tag || null);
    if (!changes) throw new HttpError(404, 'Not found');
  }

  /**
   * Keep splits right after a bank sync:
   * - A pending charge that posts comes back from Plaid under a new id (the old
   *   one is removed); its split moves to the posted transaction.
   * - If the amount changed (a tip added when a restaurant charge posts), the
   *   parts are scaled to the new amount, keeping their proportions.
   * Call after the new transactions are saved and before removed ones are deleted.
   */
  carryOverSplits(added = []): number {
    for (const t of added) {
      if (t.pending_transaction_id)
        this.#transactionSplitStore.moveSplitsToPosted(t.pending_transaction_id, t.transaction_id);
    }
    return this.rebalanceSplits();
  }

  /** Scale the parts of any split whose total no longer matches its transaction. Returns how many changed. */
  rebalanceSplits(): number {
    const splits = this.#transactionSplitStore;
    const off = this.#transactionReport.getUnbalancedSplitTransactions();
    for (const t of off) {
      const parts = splits.getSplitAmountsInOrder(t.transaction_id);
      const target = cents(t.amount);
      const old = parts.reduce((s, p) => s + cents(p.amount), 0);
      if (target === 0 || old === 0) {
        splits.deleteSplitsOfTransaction(t.transaction_id);
        continue;
      }
      const scaled = parts.map((p) => Math.round((cents(p.amount) * target) / old));
      // Rounding leftovers go on the biggest part.
      const biggest = scaled.reduce((bi, v, i) => (Math.abs(v) > Math.abs(scaled[bi]) ? i : bi), 0);
      scaled[biggest] += target - scaled.reduce((s, v) => s + v, 0);
      if (scaled.some((v) => v === 0)) {
        splits.deleteSplitsOfTransaction(t.transaction_id);
        continue;
      }
      parts.forEach((p, i) => splits.setSplitAmount(p.id, fromCents(scaled[i])));
    }
    return off.length;
  }
}

/**
 * Temporary, until follow-up PR 13: sync still takes the `data` bag, so it builds the split
 * service from it for the call. The services the server runs are built once in wiring.ts.
 */
export function buildLegacySplitService(data: Data): SplitService {
  return new SplitService({
    transactionSplitStore: data.transactionSplits,
    readonlyTransactionStore: data.transactions,
    transactionReport: data.reports.transactions,
    readonlyCategoryStore: data.categories,
    fundService: buildLegacyFundService(data),
  });
}
