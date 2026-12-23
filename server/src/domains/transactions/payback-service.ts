// Money you're owed back. A part of a charge that someone owes you is a split part with their name
// on it (split-service.ts); here the money that comes in is linked to it. A payment can cover part
// of what is owed, or several charges at once. What is still owed is always worked out, never stored.
import { isDate } from '../../utils/dates.ts';
import { badRequest, notFound } from '../../utils/http-errors.ts';
import { formatMoneyAbs, fromCents, toCents } from '../../utils/money.ts';
import type { IPaybackStore } from '../../db/interfaces/payback-store.ts';
import type { ITransactionSplitStore } from '../../db/interfaces/transaction-split-store.ts';
import type { IReadonlyTransactionStore } from '../../db/interfaces/transaction-store.ts';
import type { IReadonlyOwedReport } from '../../db/interfaces/owed-report.ts';
import type { OwedPart } from '../../../../shared/types/owed.ts';
import type { IPaybackService } from './interfaces/payback-service.ts';

export class PaybackService implements IPaybackService {
  #paybackStore: IPaybackStore;
  #transactionSplitStore: ITransactionSplitStore;
  #readonlyTransactionStore: IReadonlyTransactionStore;
  #owedReport: IReadonlyOwedReport;

  constructor({
    paybackStore,
    transactionSplitStore,
    readonlyTransactionStore,
    owedReport,
  }: {
    paybackStore: IPaybackStore;
    transactionSplitStore: ITransactionSplitStore;
    readonlyTransactionStore: IReadonlyTransactionStore;
    owedReport: IReadonlyOwedReport;
  }) {
    this.#paybackStore = paybackStore;
    this.#transactionSplitStore = transactionSplitStore;
    this.#readonlyTransactionStore = readonlyTransactionStore;
    this.#owedReport = owedReport;
  }

  addPayback(splitId: unknown, body: Record<string, unknown> | undefined, today: string): OwedPart {
    const part = this.#getOwedPart(splitId);
    const { transaction_id: transactionId, cash, amount, paid_on: paidOn } = body ?? {};
    if (toCents(part.remaining) <= 0) throw badRequest(`${part.owed_by} already paid this back`);
    if (cash === true) {
      if (transactionId != null) throw badRequest('A payment is either cash or a transaction');
      if (paidOn != null && !isDate(paidOn)) throw badRequest('paid_on must be a date (YYYY-MM-DD)');
      this.#paybackStore.insertPayback({
        split_id: part.split_id,
        transaction_id: null,
        amount: checkAmount(amount, { most: part.remaining, why: 'is still owed' }),
        paid_on: paidOn ?? today,
      });
      return this.#getOwedPart(part.split_id);
    }
    if (typeof transactionId !== 'string') throw badRequest('Pick the payment that came in');
    const available = this.#getUnusedMoneyIn(transactionId);
    if (this.#paybackStore.hasPayback(part.split_id, transactionId))
      throw badRequest('This payment is already linked to this charge');
    const most =
      available < part.remaining
        ? { most: available, why: 'of that payment is left' }
        : { most: part.remaining, why: 'is still owed' };
    this.#paybackStore.insertPayback({
      split_id: part.split_id,
      transaction_id: transactionId,
      amount: checkAmount(amount, most),
      paid_on: null,
    });
    return this.#getOwedPart(part.split_id);
  }

  fitPaybacksToPayments(): void {
    for (const { transaction_id: transactionId, excess } of this.#owedReport.getOverspentPayments()) {
      let over = toCents(excess);
      for (const p of this.#paybackStore.getPaybacksFromTransactionNewestFirst(transactionId)) {
        const left = Math.max(0, toCents(p.amount) - over);
        over -= toCents(p.amount) - left;
        if (left > 0) this.#paybackStore.setPaybackAmount(p.id, fromCents(left));
        else this.#paybackStore.deletePayback(p.id);
        if (over === 0) break;
      }
    }
  }

  deletePayback(id: unknown): OwedPart {
    const payback = this.#paybackStore.getPaybackById(Number(id));
    if (!payback) throw notFound();
    this.#paybackStore.deletePayback(payback.id);
    return this.#getOwedPart(payback.split_id);
  }

  setOwedClosed(splitId: unknown, closed: unknown, today: string): OwedPart {
    const part = this.#getOwedPart(splitId);
    if (typeof closed !== 'boolean') throw badRequest('closed must be true or false');
    if (closed && toCents(part.remaining) <= 0) throw badRequest(`${part.owed_by} already paid this back`);
    this.#transactionSplitStore.setSplitOwedClosedOn(part.split_id, closed ? (part.closed_on ?? today) : null);
    return this.#getOwedPart(part.split_id);
  }

  #getOwedPart(splitId: unknown): OwedPart {
    const part = this.#owedReport.getOwedPart(Number(splitId));
    if (!part) throw notFound();
    return part;
  }

  // How much of the money that came in with a transaction doesn't pay anything back yet.
  #getUnusedMoneyIn(transactionId: string): number {
    const txn = this.#readonlyTransactionStore.getTransactionById(transactionId);
    if (!txn) throw notFound();
    if (!(txn.amount < 0)) throw badRequest('Only money that came in can pay you back');
    // A pending one gets a new id when it posts, and its amount can still change.
    if (txn.pending) throw badRequest('This payment is still pending. Link it once it posts');
    if (txn.hidden) throw badRequest('This payment is hidden. Unhide it first');
    if (this.#transactionSplitStore.getSplitsInOrder(transactionId).length)
      throw badRequest('This payment is split. Remove the split before you link it');
    const unused = -toCents(txn.amount) - toCents(this.#paybackStore.getAmountPayingBack(transactionId));
    if (unused <= 0) throw badRequest('All of this payment is already linked');
    return fromCents(unused);
  }
}

/** The amount in whole cents: as much as fits when none is given. */
function checkAmount(value: unknown, { most, why }: { most: number; why: string }): number {
  if (value == null) return most;
  const amount = Number(value);
  if (!Number.isFinite(amount) || toCents(amount) <= 0) throw badRequest('The amount must be more than 0');
  if (toCents(amount) > toCents(most)) throw badRequest(`Only ${formatMoneyAbs(most)} ${why}`);
  return fromCents(toCents(amount));
}
