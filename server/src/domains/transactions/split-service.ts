// Split transactions: one charge counted across several categories (a Target
// run that's part groceries, part household, part a gift). The parts always
// add up to the transaction's amount. Everything that counts spending by
// category reads the transaction_lines view (see db/schema.ts), which turns a split
// transaction into one row per part. A part can be owed to you (`owed_by`: Sam's $90 of a $120
// dinner): it isn't your spending while you expect it back. What pays it back is in
// payback-service.ts. One transaction's parts are read straight from the
// transactions report (getSplitPartsInOrder).
import { isTaxTag } from '../taxes/tax-service.ts';
import { MAX_OWED_BY_LENGTH } from '../../config/constants.ts';
import { HttpError, badRequest } from '../../utils/http-errors.ts';
import { formatMoneyAbs, toCents, fromCents } from '../../utils/money.ts';
import type { IReadonlyPaybackStore } from '../../db/interfaces/payback-store.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { ITransactionSplitStore } from '../../db/interfaces/transaction-split-store.ts';
import type { IReadonlyTransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IReadonlyTransactionReport } from '../../db/interfaces/transaction-report.ts';
import type { IReadonlyCategoryStore } from '../../db/interfaces/category-store.ts';
import type { ExpenseLineWithCategory, SplitPart } from '../../db/types/transaction-report.ts';
import type { CategoryRow } from '../../db/types/category.ts';
import type { TransactionSplitRow } from '../../db/types/transaction-split.ts';
import type { IReadonlyFundService } from '../funds/interfaces/fund-service.ts';
import type { ISplitService } from './interfaces/split-service.ts';
import type { SplitPartInput } from './types/split.ts';
import type { ISharedCostService } from '../household/interfaces/shared-cost-service.ts';

// Rows from transaction_lines back to one row per transaction (the parts of a
// split added up), for anything about the purchase rather than the category.
export function wholeTransactions(lines: ExpenseLineWithCategory[]): ExpenseLineWithCategory[] {
  const byId = new Map<string, ExpenseLineWithCategory>();
  for (const t of lines) {
    const seen = byId.get(t.transaction_id);
    if (seen) seen.amount = fromCents(toCents(seen.amount) + toCents(t.amount));
    else byId.set(t.transaction_id, { ...t });
  }
  return [...byId.values()];
}

/** Only spending can be owed back: money moved or earned was never yours to spend. 400 for anything else. */
export function checkOwedCategory(category: CategoryRow | undefined): void {
  if (category?.kind !== 'expense') throw badRequest('Money you are owed back has to be in a spending category');
}

// The parts' amounts in cents, scaled to add up to `target`, keeping their proportions. Rounding
// leftovers go on the biggest one.
function scaleTo(amounts: number[], target: number): number[] {
  const old = amounts.reduce((s, v) => s + v, 0);
  const scaled = amounts.map((v) => Math.round((v * target) / old));
  const biggest = scaled.reduce((bi, v, i) => (Math.abs(v) > Math.abs(scaled[bi]) ? i : bi), 0);
  scaled[biggest] += target - scaled.reduce((s, v) => s + v, 0);
  return scaled;
}

export class SplitService implements ISplitService {
  #transactionSplitStore: ITransactionSplitStore;
  #readonlyTransactionStore: IReadonlyTransactionStore;
  #transactionReport: IReadonlyTransactionReport;
  #readonlyCategoryStore: IReadonlyCategoryStore;
  #readonlyPaybackStore: IReadonlyPaybackStore;
  #fundService: IReadonlyFundService;
  #sharedCostService: ISharedCostService;
  #transactionRunner: ITransactionRunner;

  constructor({
    transactionSplitStore,
    readonlyTransactionStore,
    transactionReport,
    readonlyCategoryStore,
    readonlyPaybackStore,
    fundService,
    sharedCostService,
    transactionRunner,
  }: {
    transactionSplitStore: ITransactionSplitStore;
    readonlyTransactionStore: IReadonlyTransactionStore;
    transactionReport: IReadonlyTransactionReport;
    readonlyCategoryStore: IReadonlyCategoryStore;
    readonlyPaybackStore: IReadonlyPaybackStore;
    fundService: IReadonlyFundService;
    sharedCostService: ISharedCostService;
    transactionRunner: ITransactionRunner;
  }) {
    this.#transactionSplitStore = transactionSplitStore;
    this.#readonlyTransactionStore = readonlyTransactionStore;
    this.#transactionReport = transactionReport;
    this.#readonlyCategoryStore = readonlyCategoryStore;
    this.#readonlyPaybackStore = readonlyPaybackStore;
    this.#fundService = fundService;
    this.#sharedCostService = sharedCostService;
    this.#transactionRunner = transactionRunner;
  }

  /** Parts for many transactions at once: Map of transaction_id -> parts. */
  getSplitsOfTransactions(transactionIds: string[]): Map<string, SplitPart[]> {
    const out = new Map<string, SplitPart[]>();
    if (!transactionIds.length) return out;
    const rows = this.#transactionReport.getSplitPartsOfTransactionsInOrder(transactionIds);
    for (const { transaction_id: id, ...part } of rows) {
      const parts = out.get(id);
      if (parts) parts.push(part);
      else out.set(id, [part]);
    }
    return out;
  }

  /**
   * Split a transaction. parts: [{ id?, category_id, amount, note?, tax_tag?, fund_id?, owed_by? }],
   * at least two (one is enough when it is owed to you), amounts with the transaction's sign that
   * add up to its amount to the cent. Replaces any earlier split; a part sent with its id keeps it,
   * and what paid it back. An empty list removes the split.
   *
   * A part someone owes you can't get lost by leaving it out: a version of the app that doesn't
   * know about them would wipe them. Its id goes in `removedOwed`, or it is sent with
   * `owed_by: null` to make it yours. Left out of a part with an id, `owed_by` stays as it was.
   */
  saveSplits(transactionId: string, parts: unknown, { removedOwed }: { removedOwed?: unknown } = {}): SplitPart[] {
    const splits = this.#transactionSplitStore;
    const txn = this.#readonlyTransactionStore.getTransactionById(transactionId);
    if (!txn) throw new HttpError(404, 'Not found');
    if (!Array.isArray(parts)) throw badRequest('splits must be a list');
    const before = new Map(splits.getSplitsInOrder(transactionId).map((s) => [s.id, s]));
    if (parts.length > 20) throw badRequest('A split can have at most 20 parts');
    if (parts.length && this.#readonlyPaybackStore.getAmountPayingBack(transactionId) > 0)
      throw badRequest('This money pays back a charge. Unlink it before you split it');
    const kept = new Set<number>();
    const clean = parts.map((p: SplitPartInput | null | undefined) => {
      const amount = Number(p?.amount);
      // A missing part has no amount either.
      if (!p || !Number.isFinite(amount) || toCents(amount) === 0) throw badRequest('Every part needs an amount');
      const category = this.#readonlyCategoryStore.getCategoryById(Number(p.category_id));
      if (!category) throw badRequest('Every part needs a category');
      const tag = p.tax_tag ?? null;
      if (tag !== null && tag !== 'none' && !isTaxTag(tag)) throw badRequest('Unknown tax tag');
      const note = p.note == null ? null : String(p.note).trim().slice(0, 200) || null;
      // An id that isn't one of its parts (Undo brings back a part that is gone) makes a new part.
      const old = p.id == null || kept.has(Number(p.id)) ? undefined : before.get(Number(p.id));
      if (old) kept.add(old.id);
      const owedBy = p.owed_by === undefined ? (old?.owed_by ?? null) : this.#checkOwedBy(p.owed_by);
      if (owedBy !== null) {
        checkOwedCategory(category);
        if (amount < 0) throw badRequest('Only money you spent can be owed back to you');
      }
      if (old) this.#checkPaidBack(old, { owedBy, amount });
      return {
        id: old?.id,
        category_id: category.id,
        amount: toCents(amount),
        note,
        // Past the check above, a tag is a string ('none' or a tax tag) or null.
        tax_tag: typeof tag === 'string' ? tag : null,
        fund_id: this.#fundService.checkFundId(p.fund_id),
        owed_by: owedBy,
      };
    });
    if (clean.length === 1 && clean[0].owed_by === null) throw badRequest('A split needs at least two parts');
    const total = clean.reduce((s, p) => s + p.amount, 0);
    if (clean.length && total !== toCents(txn.amount)) {
      const diff = fromCents(toCents(txn.amount) - total);
      throw badRequest(
        `The parts add up to $${fromCents(total).toFixed(2)}, not $${Math.abs(txn.amount).toFixed(2)}` +
          ` (${diff > 0 ? `$${diff.toFixed(2)} left` : `$${(-diff).toFixed(2)} too much`})`,
      );
    }
    if (clean.some((p) => p.owed_by !== null) && clean.some((p) => p.amount < 0))
      throw badRequest('You can only be owed a part of what you spent');
    const removed = [...before.values()].filter((s) => !kept.has(s.id));
    const removable = new Set(Array.isArray(removedOwed) ? removedOwed.map(Number) : []);
    for (const s of removed) {
      if (s.owed_by === null) continue;
      if (!removable.has(s.id))
        throw badRequest(`${s.owed_by} owes you ${formatMoneyAbs(s.amount)} of this. Change that first`);
      this.#checkPaidBack(s, { owedBy: null, amount: 0 });
    }
    this.#transactionRunner.runInTransaction(() => {
      for (const s of removed) splits.deleteSplit(s.id);
      clean.forEach(({ id, ...p }, i) => {
        const part = { ...p, amount: fromCents(p.amount), sort_order: i };
        if (id === undefined) splits.insertSplit({ ...part, transaction_id: transactionId });
        else splits.updateSplit({ ...part, id });
      });
      this.#sharedCostService.fitSharesToCharges();
    });
    return this.#transactionReport.getSplitPartsInOrder(transactionId);
  }

  /** Who owes a part, as typed: a short name, or null for a part that is yours. */
  #checkOwedBy(value: unknown): string | null {
    if (value === null) return null;
    if (typeof value !== 'string') throw badRequest('owed_by must be a name or null');
    const name = value.trim();
    if (!name) throw badRequest('Who owes you this?');
    if (name.length > MAX_OWED_BY_LENGTH) throw badRequest(`A name can be at most ${MAX_OWED_BY_LENGTH} characters`);
    return name;
  }

  /** What was already paid back on a part stays: it can't become less than that, or yours. */
  #checkPaidBack(part: TransactionSplitRow, { owedBy, amount }: { owedBy: string | null; amount: number }): void {
    const paid = this.#readonlyPaybackStore.getPaidBackOnSplit(part.id);
    if (toCents(paid) === 0) return;
    if (owedBy === null)
      throw badRequest(`${formatMoneyAbs(paid)} of this was already paid back. Unlink the payment first`);
    if (toCents(amount) < toCents(paid))
      throw badRequest(`${formatMoneyAbs(paid)} of this was already paid back, so it can't be less than that`);
  }

  /** Tag one part for the tax helper: a tag id, 'none', or null to use the transaction's tag. */
  setSplitTaxTag(transactionId: string, splitId: unknown, tag: string | null | undefined): void {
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
   *   parts are scaled to the new amount, keeping their proportions. What someone owes you
   *   stays as you typed it, and your share takes the difference.
   * Call after the new transactions are saved and before removed ones are deleted.
   */
  carryOverSplits(added: { transaction_id: string; pending_transaction_id?: string | null }[] = []): number {
    for (const t of added) {
      const pendingId = t.pending_transaction_id;
      if (!pendingId || pendingId === t.transaction_id) continue;
      this.moveSplitsToReplacement(pendingId, t.transaction_id);
    }
    return this.rebalanceSplits();
  }

  moveSplitsToReplacement(oldId: string, newId: string): void {
    const splits = this.#transactionSplitStore;
    // 0: nobody owes you a part. 1: someone does. 2: and paid some of it.
    const worth = (id: string) => {
      const owed = splits.getSplitsInOrder(id).filter((s) => s.owed_by !== null);
      if (!owed.length) return 0;
      return owed.some((s) => this.#readonlyPaybackStore.getPaidBackOnSplit(s.id) > 0) ? 2 : 1;
    };
    if (worth(oldId) > worth(newId)) splits.deleteSplitsOfTransaction(newId);
    splits.moveSplitsToPosted(oldId, newId);
  }

  /** Fit the parts of any split whose total no longer matches its transaction. Returns how many changed. */
  rebalanceSplits(): number {
    const splits = this.#transactionSplitStore;
    const off = this.#transactionReport.getUnbalancedSplitTransactions();
    for (const t of off) {
      const parts = splits.getSplitsInOrder(t.transaction_id);
      const target = toCents(t.amount);
      if (parts.some((p) => p.owed_by !== null)) {
        this.#rebalanceOwed(parts, target);
        continue;
      }
      const amounts = parts.map((p) => toCents(p.amount));
      const total = amounts.reduce((s, v) => s + v, 0);
      const scaled = target === 0 || total === 0 ? [] : scaleTo(amounts, target);
      if (!scaled.length || scaled.some((v) => v === 0)) {
        splits.deleteSplitsOfTransaction(t.transaction_id);
        continue;
      }
      parts.forEach((p, i) => splits.setSplitAmount(p.id, fromCents(scaled[i])));
    }
    return off.length;
  }

  // Someone owes you a part of it: they owe what you typed, so your own parts take the difference (a
  // tip), in a new part when you had none. When the charge is less than what is owed, those
  // parts give up what isn't paid back yet, in proportion. One with a payment is never deleted, so
  // when more was paid back than the charge now costs, the parts stay above it.
  #rebalanceOwed(parts: TransactionSplitRow[], target: number): void {
    const splits = this.#transactionSplitStore;
    const owed = parts.filter((p) => p.owed_by !== null);
    const yours = parts.filter((p) => p.owed_by === null);
    const rest = target - owed.reduce((s, p) => s + toCents(p.amount), 0);
    if (rest > 0) {
      if (!yours.length) {
        const { id: _, owed_closed_on: __, ...like } = owed.reduce((a, b) => (b.amount > a.amount ? b : a));
        splits.insertSplit({
          ...like,
          category_id: like.category_id!, // null only while a category is being deleted
          amount: fromCents(rest),
          note: null,
          owed_by: null,
          sort_order: parts.length,
        });
        return;
      }
      const amounts = yours.map((p) => toCents(p.amount));
      const scaled = amounts.reduce((s, v) => s + v, 0) > 0 ? scaleTo(amounts, rest) : [rest];
      yours.forEach((p, i) => {
        if (scaled[i]) splits.setSplitAmount(p.id, fromCents(scaled[i]));
        else splits.deleteSplit(p.id);
      });
      return;
    }
    for (const p of yours) splits.deleteSplit(p.id);
    if (rest === 0) return;
    const unpaid = owed.map((p) => {
      const paid = toCents(this.#readonlyPaybackStore.getPaidBackOnSplit(p.id));
      return Math.max(0, toCents(p.amount) - paid);
    });
    const unpaidTotal = unpaid.reduce((s, v) => s + v, 0);
    if (unpaidTotal === 0) return;
    const left = scaleTo(unpaid, Math.max(0, unpaidTotal + rest));
    owed.forEach((p, i) => {
      const amount = toCents(p.amount) - unpaid[i] + left[i];
      if (amount > 0) splits.setSplitAmount(p.id, fromCents(amount));
      else splits.deleteSplit(p.id);
    });
  }
}
