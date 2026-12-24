// Who owes whom (issue #131): a charge paid from one person's account and shared with another, and the
// payments that settle it. It never changes the budget, which counts each charge once, whoever paid.
//
// What is owed is saved with the charge and follows it (fitSharesToCharges), so it is still there when the
// charge goes with its bank. It is a part of what the charge costs the household: a friend's part of the
// dinner (split-service.ts) isn't shared again.
import { isDate } from '../../utils/dates.ts';
import { HttpError, badRequest, notFound } from '../../utils/http-errors.ts';
import { formatMoneyAbs, fromCents, toCents } from '../../utils/money.ts';
import { isObject } from '../../utils/values.ts';
import type { ISharedCostStore } from '../../db/interfaces/shared-cost-store.ts';
import type { IReadonlyPaybackStore } from '../../db/interfaces/payback-store.ts';
import type { ISettleUpStore } from '../../db/interfaces/settle-up-store.ts';
import type { IUsualSplitStore } from '../../db/interfaces/usual-split-store.ts';
import type { IReadonlyPersonStore } from '../../db/interfaces/person-store.ts';
import type { IReadonlySharedCostReport } from '../../db/interfaces/shared-cost-report.ts';
import type { PersonRow } from '../../db/types/person.ts';
import type { ShareableCharge, SharedCostRow } from '../../db/types/shared-cost.ts';
import type { BulkFields, TransactionBefore } from '../../../../shared/types/transactions.ts';
import type {
  CostShare,
  SharedPayment,
  ShareBefore,
  ShareChange,
  SharedBalance,
  SharedEntry,
} from '../../../../shared/types/shared-costs.ts';
import type { ISharedCostService } from './interfaces/shared-cost-service.ts';

const HALF = 50;

/** How much of a charge the other one pays: a percentage or an amount. */
type Part = Pick<CostShare, 'percent' | 'fixed_amount'>;

export class SharedCostService implements ISharedCostService {
  #sharedCostStore: ISharedCostStore;
  #settleUpStore: ISettleUpStore;
  #readonlyPaybackStore: IReadonlyPaybackStore;
  #usualSplitStore: IUsualSplitStore;
  #readonlyPersonStore: IReadonlyPersonStore;
  #sharedCostReport: IReadonlySharedCostReport;

  constructor({
    sharedCostStore,
    settleUpStore,
    readonlyPaybackStore,
    usualSplitStore,
    readonlyPersonStore,
    sharedCostReport,
  }: {
    sharedCostStore: ISharedCostStore;
    settleUpStore: ISettleUpStore;
    readonlyPaybackStore: IReadonlyPaybackStore;
    usualSplitStore: IUsualSplitStore;
    readonlyPersonStore: IReadonlyPersonStore;
    sharedCostReport: IReadonlySharedCostReport;
  }) {
    this.#sharedCostStore = sharedCostStore;
    this.#settleUpStore = settleUpStore;
    this.#readonlyPaybackStore = readonlyPaybackStore;
    this.#usualSplitStore = usualSplitStore;
    this.#readonlyPersonStore = readonlyPersonStore;
    this.#sharedCostReport = sharedCostReport;
  }

  getSharesOfTransactions(transactionIds: string[]): Map<string, CostShare> {
    if (!transactionIds.length) return new Map();
    return new Map(
      this.#sharedCostStore
        .getSharedCostsOfTransactions(transactionIds)
        .map((cost) => [cost.transaction_id!, toShare(cost)]),
    );
  }

  setShare(transactionId: string, personId: number, body: Record<string, unknown> | undefined): ShareChange {
    const charge = this.#sharedCostReport.getShareableCharge(transactionId);
    if (!charge) throw notFound();
    const { person_id: otherId, percent = null, amount = null } = body ?? {};
    const shared = this.#sharedCostStore.getSharedCostOfTransaction(transactionId);
    const before = { transaction_id: transactionId, share: shared ? toShare(shared) : null };
    if (Boolean(shared) !== (otherId !== null) && this.#isTiedToPayback(charge))
      throw badRequest(
        shared
          ? 'Everyone sees what this is linked to, under Owed to you or as a payment. Unlink that first'
          : 'This is linked to something only you see, under Owed to you or as a payment. Unlink that first',
      );
    if (otherId === null) {
      if (shared) this.deleteSharedCost(personId, shared.id);
      return { share: null, before };
    }
    if (shared && !isBetween(shared, personId)) throw badRequest('Two others already share this one');
    const pair = this.#getPair(charge, personId, this.#getOther(personId, otherId).id);
    return { share: this.#saveShare(charge, pair, readPart(percent, amount)), before };
  }

  setShareOfOne(transactionId: string, personId: number, share: BulkFields['share']): boolean {
    const shared = this.#sharedCostStore.getSharedCostOfTransaction(transactionId);
    if (!share) {
      if (!shared || !isBetween(shared, personId) || this.#getOnlyOneToStop(shared, personId)) return false;
      if (this.#isTiedToPayback(this.#sharedCostReport.getShareableCharge(transactionId))) return false;
      this.#sharedCostStore.deleteSharedCost(shared.id);
      return true;
    }
    const other = this.#getOther(personId, share.person_id);
    const charge = this.#sharedCostReport.getShareableCharge(transactionId);
    if (!charge || charge.not_spending || (shared && !isBetween(shared, personId))) return false;
    if (!shared && this.#isTiedToPayback(charge)) return false;
    // Whether this one can be shared depends on its account: the rest of the list still is.
    const payer = shared?.paid_by ?? charge.account_person_id;
    if (payer === null || (payer !== personId && payer !== other.id)) return false;
    const pair = payer === personId ? { paidBy: personId, owedBy: other.id } : { paidBy: payer, owedBy: personId };
    const percent = share.part === 'all' ? 100 : this.#getUsualPercent(pair.paidBy, pair.owedBy);
    if (partOf(charge.amount, { percent, fixed_amount: null }) === 0) return false;
    this.#saveShare(charge, pair, { percent, fixed_amount: null });
    return true;
  }

  restoreShare(transactionId: string, personId: number, share: TransactionBefore['share']): boolean {
    const charge = this.#sharedCostReport.getShareableCharge(transactionId);
    const shared = this.#sharedCostStore.getSharedCostOfTransaction(transactionId);
    if (!charge || (shared && !isBetween(shared, personId))) return false;
    if (Boolean(shared) !== Boolean(share) && this.#isTiedToPayback(charge)) return false;
    if (!share) {
      if (shared && this.#getOnlyOneToStop(shared, personId)) return false;
      if (shared) this.#sharedCostStore.deleteSharedCost(shared.id);
      return true;
    }
    if (!isObject(share) || !isBetween(share, personId)) throw badRequest('Unknown share');
    this.#getOther(personId, share.paid_by === personId ? share.owed_by : share.paid_by);
    const part = readPart(share.percent, share.fixed_amount);
    const payer = shared?.paid_by ?? charge.account_person_id;
    if (payer !== null && payer !== share.paid_by) return false;
    if (partOf(charge.amount, part) === 0) return false; // nothing of it is the household's any more
    this.#saveShare(charge, { paidBy: share.paid_by, owedBy: share.owed_by }, part);
    return true;
  }

  moveShare(fromId: string, toId: string): void {
    this.#sharedCostStore.moveSharedCostToTransaction(fromId, toId);
    // The other one had a share of its own: this one would be owed twice.
    this.dropShare(fromId);
  }

  dropShare(transactionId: string): void {
    this.#sharedCostStore.deleteSharedCostOfTransaction(transactionId);
  }

  fitSharesToCharges(): void {
    for (const cost of this.#sharedCostReport.getLinkedSharedCosts()) {
      const amount = partOf(cost.charge_amount, cost);
      const { charge_name: name, charge_date: date } = cost;
      if (amount === cost.amount && name === cost.name && date === cost.date) continue;
      this.#sharedCostStore.setSharedCostFit({ id: cost.id, name, date, amount });
    }
  }

  getBalances(personId: number): SharedBalance[] {
    const balances = new Map(
      this.#sharedCostReport.getBalancesWith(personId).map((row) => [row.person_id, row.balance]),
    );
    return this.#readonlyPersonStore
      .getPeopleOwnerFirst()
      .filter((p) => p.id !== personId)
      .map((p) => ({
        person_id: p.id,
        name: p.name,
        balance: balances.get(p.id) ?? 0,
        used: balances.has(p.id),
        their_percent: this.#getUsualPercent(personId, p.id),
      }));
  }

  getEntries(personId: number, otherId: unknown): SharedEntry[] {
    const other = this.#getOther(personId, Number(otherId), notFound);
    return this.#sharedCostReport
      .getEntriesBetweenNewestFirst(personId, other.id)
      .map(({ kind, id, name, date, transaction_id, paid_by, charge_amount, amount }) => ({
        kind,
        id,
        name,
        date,
        transaction_id,
        paid_by,
        charge_amount,
        amount: paid_by === personId ? amount : -amount,
      }));
  }

  setUsualSplit(personId: number, otherId: unknown, percent: unknown): void {
    const other = this.#getOther(personId, Number(otherId), notFound);
    if (typeof percent !== 'number' || !Number.isInteger(percent) || percent < 1 || percent > 99)
      throw badRequest('Their part must be a whole percentage from 1 to 99');
    this.#usualSplitStore.setUsualPercent(other.id, personId, percent);
  }

  addPayment(personId: number, otherId: unknown, body: Record<string, unknown> | undefined, today: string): number {
    const other = this.#getOther(personId, Number(otherId), notFound);
    const { from_id: fromId, amount = null, paid_on: paidOn = null } = body ?? {};
    if (fromId !== personId && fromId !== other.id) throw badRequest('Say which of you two paid');
    const { balance } = this.getBalances(personId).find((b) => b.person_id === other.id)!; // the person just found
    const most = Math.abs(toCents(balance));
    if (!most) throw badRequest(`You and ${other.name} are even: there is nothing to settle`);
    const [from, to] = balance > 0 ? [other.id, personId] : [personId, other.id];
    // Something was shared since you looked, and now the other one owes.
    if (fromId !== from)
      throw new HttpError(409, 'What you owe each other has changed. Look again before you settle up');
    const cents = amount === null ? most : toCents(Number(amount));
    if (!(cents > 0)) throw badRequest('The amount must be more than 0');
    if (cents > most) throw badRequest(`Only ${formatMoneyAbs(fromCents(most))} is owed`);
    if (paidOn !== null && (!isDate(paidOn) || paidOn > today)) throw badRequest('Pick a day up to today');
    return this.#settleUpStore.insertSettleUp({
      from_id: from,
      to_id: to,
      amount: fromCents(cents),
      paid_on: paidOn ?? today,
    }).id;
  }

  deletePayment(personId: number, id: unknown): SharedPayment {
    const payment = this.#settleUpStore.getSettleUpById(Number(id));
    if (!payment || (payment.from_id !== personId && payment.to_id !== personId)) throw notFound();
    this.#settleUpStore.deleteSettleUp(payment.id);
    return { from_id: payment.from_id, to_id: payment.to_id, amount: payment.amount, paid_on: payment.paid_on };
  }

  restorePayment(personId: number, body: Record<string, unknown> | undefined, today: string): number {
    const { from_id: fromId, to_id: toId, amount, paid_on: paidOn } = body ?? {};
    const other = this.#getOther(personId, fromId === personId ? toId : fromId);
    if (fromId !== personId && toId !== personId) throw badRequest('This payment isn’t yours');
    const cents = typeof amount === 'number' ? toCents(amount) : 0;
    if (!(cents > 0) || !Number.isFinite(cents)) throw badRequest('The amount must be more than 0');
    if (!isDate(paidOn) || paidOn > today) throw badRequest('Pick a day up to today');
    const [from, to] = fromId === personId ? [personId, other.id] : [other.id, personId];
    return this.#settleUpStore.insertSettleUp({ from_id: from, to_id: to, amount: fromCents(cents), paid_on: paidOn })
      .id;
  }

  deleteSharedCost(personId: number, id: unknown): ShareBefore | null {
    const cost = this.#sharedCostStore.getSharedCostById(Number(id));
    if (!cost || !isBetween(cost, personId)) throw notFound();
    const onlyOne = this.#getOnlyOneToStop(cost, personId);
    if (onlyOne)
      throw badRequest(`It is from ${onlyOne.name}’s private account, so only ${onlyOne.name} can stop sharing it`);
    if (cost.transaction_id && this.#isTiedToPayback(this.#sharedCostReport.getShareableCharge(cost.transaction_id)))
      throw badRequest('Everyone sees what this is linked to, under Owed to you or as a payment. Unlink that first');
    this.#sharedCostStore.deleteSharedCost(cost.id);
    return cost.transaction_id === null ? null : { transaction_id: cost.transaction_id, share: toShare(cost) };
  }

  // A charge from a private account is only seen while it is shared. For anyone but the account's owner, to stop
  // sharing it would make it vanish, with no way to put it back.
  #getOnlyOneToStop({ transaction_id: id }: SharedCostRow, personId: number): PersonRow | undefined {
    const owner = id === null ? null : this.#sharedCostReport.getShareableCharge(id)?.private_to;
    return owner && owner !== personId ? this.#readonlyPersonStore.getPersonById(owner) : undefined;
  }

  // From a private account, sharing it or stopping that changes who sees it. What it is linked to, a payment or the
  // charge it pays back, would be seen by others than it is, and money would count twice or not at all.
  #isTiedToPayback(charge: ShareableCharge | undefined): boolean {
    return Boolean(charge?.private_to) && this.#readonlyPaybackStore.hasLinkedPayback(charge!.transaction_id);
  }

  /** Someone who uses the app, other than `personId`. */
  #getOther(personId: number, otherId: unknown, error: () => Error = () => badRequest('Unknown person')): PersonRow {
    const other = typeof otherId === 'number' ? this.#readonlyPersonStore.getPersonById(otherId) : undefined;
    if (!other || other.id === personId) throw error();
    return other;
  }

  /** What the other one pays, in percent, when `payerId` paid and they split it the usual way. */
  #getUsualPercent(payerId: number, otherId: number): number {
    return this.#usualSplitStore.getUsualPercent(otherId, payerId) ?? HALF;
  }

  // Who paid and who owes. A shared charge says who paid it, also when its account is everyone's or someone
  // else's by now. Any other goes by its account.
  #getPair(charge: ShareableCharge, personId: number, otherId: number): { paidBy: number; owedBy: number } {
    if (charge.not_spending) throw badRequest('Only spending and refunds can be shared');
    const payer =
      this.#sharedCostStore.getSharedCostOfTransaction(charge.transaction_id)?.paid_by ?? charge.account_person_id;
    if (payer === null)
      throw badRequest(
        'This account is everyone’s, so nobody owes anyone for it. Say whose it is in Settings > Accounts',
      );
    if (payer === personId) return { paidBy: personId, owedBy: otherId };
    if (payer === otherId) return { paidBy: otherId, owedBy: personId };
    throw badRequest('You can only share what one of you two paid');
  }

  #saveShare(charge: ShareableCharge, { paidBy, owedBy }: { paidBy: number; owedBy: number }, part: Part): CostShare {
    const amount = partOf(charge.amount, part);
    if (amount === 0) throw badRequest('There is nothing in this charge to share');
    const share = { paid_by: paidBy, owed_by: owedBy, ...part, amount };
    this.#sharedCostStore.upsertSharedCost({
      transaction_id: charge.transaction_id,
      name: charge.name,
      date: charge.date,
      ...share,
    });
    return share;
  }
}

const isBetween = (share: Pick<CostShare, 'paid_by' | 'owed_by'>, personId: number): boolean =>
  share.paid_by === personId || share.owed_by === personId;

const toShare = ({ paid_by, owed_by, percent, fixed_amount, amount }: SharedCostRow): CostShare => ({
  paid_by,
  owed_by,
  percent,
  fixed_amount,
  amount,
});

/** What the other one owes of a charge: never more than all of it, and an odd cent stays with who paid. */
function partOf(charge: number, { percent, fixed_amount: fixed }: Part): number {
  const all = Math.abs(toCents(charge));
  const cents = percent === null ? Math.min(all, toCents(fixed!)) : Math.floor((all * percent) / 100);
  return fromCents(charge < 0 ? -cents || 0 : cents);
}

/** A percentage or an amount, one of the two. */
function readPart(percent: unknown, amount: unknown): Part {
  if (percent !== null && amount === null) {
    if (typeof percent !== 'number' || !Number.isInteger(percent) || percent < 1 || percent > 100)
      throw badRequest('percent must be a whole number from 1 to 100');
    return { percent, fixed_amount: null };
  }
  const cents = toCents(Number(amount));
  if (percent !== null || !(cents > 0) || !Number.isFinite(cents)) throw badRequest('Enter how much of it to share');
  return { percent: null, fixed_amount: fromCents(cents) };
}
