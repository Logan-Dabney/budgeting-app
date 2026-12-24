// Accounts you keep up to date yourself: cash, a car or home, crypto, a
// personal loan and so on. They live in the same accounts table as linked
// accounts (under one item with kind 'manual'), so net worth and the debt
// planner include them without special cases.
import { randomUUID } from 'node:crypto';
import { PROPERTY_TYPES } from '../home/home-value-service.ts';
import { PRIVATE_FROM_START } from '../../config/constants.ts';
import { HttpError } from '../../utils/http-errors.ts';
import { toNumberOrNull } from '../../utils/values.ts';
import type { AccountRow, ManualAccountFields } from '../../db/types/account.ts';
import type { ISharedCostService } from '../household/interfaces/shared-cost-service.ts';
import type { ITransactionRunner } from '../../db/interfaces/transaction-runner.ts';
import type { IFormerAccountService } from './interfaces/former-account-service.ts';
import type { ILinkStore } from '../../db/interfaces/link-store.ts';
import type { IAccountStore } from '../../db/interfaces/account-store.ts';
import type { IReadonlyAccountReport } from '../../db/interfaces/account-report.ts';
import type { IMortgageDetailsStore } from '../../db/interfaces/mortgage-details-store.ts';
import type { IHomeValueStore } from '../../db/interfaces/home-value-store.ts';
import type { IMortgageService } from './interfaces/mortgage-service.ts';
import type { IHomeValueService } from '../home/interfaces/home-value-service.ts';
import type { INetWorthService } from '../insights/interfaces/net-worth-service.ts';
import type { IManualAccountService } from './interfaces/manual-account-service.ts';
import type {
  ManualAccount,
  ManualAccountsOverview,
  ManualFields,
  ManualKind,
  ManualKindKey,
} from './types/manual-account.ts';

export const MANUAL_ITEM_ID = 'manual';

export const MANUAL_KINDS: Record<ManualKindKey, ManualKind> = {
  cash: { label: 'Cash', type: 'depository', subtype: 'cash' },
  // A bank that can't be linked: keep it current by importing its files.
  bank_account: { label: 'Bank account (not linked)', type: 'depository', subtype: 'checking' },
  crypto: { label: 'Crypto', type: 'investment', subtype: 'crypto' },
  investment: { label: 'Other investment', type: 'investment', subtype: 'other investment' },
  vehicle: { label: 'Car or vehicle', type: 'other', subtype: 'vehicle' },
  property: { label: 'Home or property', type: 'other', subtype: 'property' },
  other_asset: { label: 'Something else I own', type: 'other', subtype: 'other asset' },
  credit_card: { label: 'Credit card', type: 'credit', subtype: 'credit card', debt: true },
  personal_loan: { label: 'Personal loan', type: 'loan', subtype: 'personal loan', debt: true },
  auto_loan: { label: 'Car loan', type: 'loan', subtype: 'auto loan', debt: true },
  student_loan: { label: 'Student loan', type: 'loan', subtype: 'student loan', debt: true },
  mortgage: { label: 'Mortgage', type: 'loan', subtype: 'mortgage', debt: true },
  other_debt: { label: 'Something else I owe', type: 'loan', subtype: 'other debt', debt: true },
};

const isManualKind = (k: unknown): k is ManualKindKey => typeof k === 'string' && Object.hasOwn(MANUAL_KINDS, k);

const kindOf = (account: Pick<AccountRow, 'type' | 'subtype'>): string | null =>
  Object.entries(MANUAL_KINDS).find(([, k]) => k.type === account.type && k.subtype === account.subtype)?.[0] ?? null;

export function isDebt(account: Pick<AccountRow, 'type'>): boolean {
  return account.type === 'credit' || account.type === 'loan';
}

/** What validate() accepts from a request body; `existing` is the account being changed, null for a new one. */
function validate(body: Record<string, unknown>, existing: ManualAccount | null): ManualFields {
  const out: ManualFields = {};
  if (body.name !== undefined || !existing) {
    if (!String(body.name ?? '').trim()) throw new HttpError(400, 'name is required');
    out.name = String(body.name).trim();
  }
  if (body.kind !== undefined || !existing) {
    if (!isManualKind(body.kind)) throw new HttpError(400, 'Unknown account kind');
    out.kind = body.kind;
  }
  if (body.balance !== undefined || !existing) {
    const balance = Number(body.balance);
    if (!Number.isFinite(balance) || balance < 0) {
      throw new HttpError(400, 'balance must be 0 or more (enter what you owe as a positive number)');
    }
    out.balance = balance;
  }
  for (const key of ['interest_rate', 'min_payment'] as const) {
    if (body[key] === undefined) continue;
    const v = toNumberOrNull(body[key]);
    if (v !== null && (!Number.isFinite(v) || v < 0)) throw new HttpError(400, `${key} must be 0 or more`);
    out[key] = v;
  }
  if (body.note !== undefined) out.note = body.note ? String(body.note).slice(0, 500) : null;
  // Mortgages only: how much of each payment is escrow, and how the payment
  // reads on your bank statement (to pick it out when you have two).
  if (body.escrow_monthly !== undefined) {
    const v = toNumberOrNull(body.escrow_monthly);
    if (v !== null && (!Number.isFinite(v) || v < 0)) throw new HttpError(400, 'escrow_monthly must be 0 or more');
    out.escrowMonthly = v;
  }
  if (body.payment_match !== undefined) out.paymentMatch = body.payment_match ? String(body.payment_match) : null;
  // Homes only: the address for automatic value estimates.
  if (body.address !== undefined) out.address = body.address ? String(body.address).trim().slice(0, 200) || null : null;
  if (body.property_type !== undefined) {
    const propertyType = body.property_type;
    if (propertyType && (typeof propertyType !== 'string' || !PROPERTY_TYPES.includes(propertyType))) {
      throw new HttpError(400, 'Unknown property type');
    }
    out.propertyType = typeof propertyType === 'string' && propertyType ? propertyType : null;
  }
  if (body.auto_update !== undefined) out.autoUpdate = Boolean(body.auto_update);
  const limits = { bedrooms: 50, bathrooms: 50, square_footage: 100000 };
  for (const [key, max] of Object.entries(limits)) {
    if (body[key] === undefined) continue;
    const v = toNumberOrNull(body[key]);
    if (v !== null && (!Number.isFinite(v) || v < 0 || v > max))
      throw new HttpError(400, `${key.replace('_', ' ')} doesn't look right`);
    (out.details ??= {})[key] = v;
  }
  if (body.mortgage_account_id !== undefined) {
    const id = body.mortgage_account_id;
    if (id && typeof id !== 'string' && typeof id !== 'number')
      throw new HttpError(400, 'Pick the mortgage from the list');
    out.mortgageAccountId = id ? String(id) : null;
  }
  if (out.autoUpdate && !(out.address ?? existing?.address)) {
    throw new HttpError(400, 'Add the address so the value can update itself');
  }
  return out;
}

export class ManualAccountService implements IManualAccountService {
  #linkStore: ILinkStore;
  #accountStore: IAccountStore;
  #accountReport: IReadonlyAccountReport;
  #mortgageDetailsStore: IMortgageDetailsStore;
  #homeValueStore: IHomeValueStore;
  #mortgageService: IMortgageService;
  #homeValueService: IHomeValueService;
  #netWorthService: INetWorthService;
  #sharedCostService: ISharedCostService;
  #formerAccountService: IFormerAccountService;
  #transactionRunner: ITransactionRunner;

  constructor({
    linkStore,
    accountStore,
    accountReport,
    mortgageDetailsStore,
    homeValueStore,
    mortgageService,
    homeValueService,
    netWorthService,
    sharedCostService,
    formerAccountService,
    transactionRunner,
  }: {
    linkStore: ILinkStore;
    accountStore: IAccountStore;
    accountReport: IReadonlyAccountReport;
    mortgageDetailsStore: IMortgageDetailsStore;
    homeValueStore: IHomeValueStore;
    mortgageService: IMortgageService;
    homeValueService: IHomeValueService;
    netWorthService: INetWorthService;
    sharedCostService: ISharedCostService;
    formerAccountService: IFormerAccountService;
    transactionRunner: ITransactionRunner;
  }) {
    this.#linkStore = linkStore;
    this.#accountStore = accountStore;
    this.#accountReport = accountReport;
    this.#mortgageDetailsStore = mortgageDetailsStore;
    this.#homeValueStore = homeValueStore;
    this.#mortgageService = mortgageService;
    this.#homeValueService = homeValueService;
    this.#netWorthService = netWorthService;
    this.#sharedCostService = sharedCostService;
    this.#formerAccountService = formerAccountService;
    this.#transactionRunner = transactionRunner;
  }

  #ensureManualItem() {
    this.#linkStore.insertManualLinkIfMissing(MANUAL_ITEM_ID);
  }

  getManualAccounts(viewerId: number): ManualAccount[] {
    return this.#accountReport.getManualAccountsByName(viewerId).map((a) => ({ ...a, manual_kind: kindOf(a) }));
  }

  // A mortgage you add keeps itself current: the balance you enter today is the
  // starting point, and each mortgage payment after today brings it down.
  #afterMortgageSave(id: string, kindKey: string | null, v: ManualFields, today: string, balanceChanged: boolean) {
    if (kindKey !== 'mortgage') {
      this.#mortgageDetailsStore.deleteMortgageDetails(id);
      return;
    }
    const opts = { escrowMonthly: v.escrowMonthly, paymentMatch: v.paymentMatch };
    const anchored = this.#mortgageDetailsStore.getMortgageDetails(id)?.anchor_date;
    if (balanceChanged || !anchored) {
      const balance = this.#accountStore.getAccountById(id)!.balance_current; // the account just saved
      this.#mortgageService.setManualMortgageAnchor(id, balance, today, opts);
    } else {
      this.#mortgageService.setManualMortgageOptions(id, opts);
    }
    this.#mortgageService.updateManualMortgages();
  }

  #afterHomeSave(id: string, kindKey: string | null, v: ManualFields) {
    if (kindKey !== 'property') {
      this.#homeValueStore.deleteHomeValue(id);
      return;
    }
    this.#homeValueService.saveHomeDetails(id, {
      address: v.address,
      propertyType: v.propertyType,
      autoUpdate: v.autoUpdate,
      mortgageAccountId: v.mortgageAccountId,
      details: v.details,
    });
  }

  createManualAccount(
    body: Record<string, unknown>,
    today: string,
    addedBy: number,
    onlyMe = false,
  ): ManualAccount | null {
    const v = validate(body, null);
    this.#checkMortgageOfHome(v, onlyMe);
    const { name, kind: kindKey, balance } = v;
    // validate() requires all three for a new account.
    if (name === undefined || kindKey === undefined || balance === undefined) throw new Error('Incomplete account');
    this.#ensureManualItem();
    const kind = MANUAL_KINDS[kindKey];
    const id = `manual-${randomUUID()}`;
    this.#accountStore.insertManualAccount(id, MANUAL_ITEM_ID, {
      name,
      type: kind.type,
      subtype: kind.subtype,
      balance_current: balance,
      balance_available: kind.type === 'depository' ? balance : null,
      interest_rate: kind.debt ? (v.interest_rate ?? null) : null,
      min_payment: kind.debt ? (v.min_payment ?? null) : null,
      note: v.note ?? null,
      added_by: addedBy,
      person_id: onlyMe ? addedBy : null,
      private_from: onlyMe ? PRIVATE_FROM_START : null,
    });
    this.#afterMortgageSave(id, kindKey, v, today, true);
    this.#afterHomeSave(id, kindKey, v);
    return this.#getManualAccount(id);
  }

  // A home's equity counts its mortgage, so both are everyone's or both are private.
  #checkMortgageOfHome({ mortgageAccountId: id }: ManualFields, isPrivate: boolean): void {
    const mortgage = id ? this.#accountStore.getAccountById(id) : undefined;
    if (mortgage && (mortgage.private_from !== null) !== isPrivate)
      throw new HttpError(400, 'Only one of the home and its mortgage is private, so they can’t go together');
  }

  #getManualAccount(id: string): ManualAccount | null {
    const a = this.#accountReport.getManualAccountById(id);
    return a ? { ...a, manual_kind: kindOf(a) } : null;
  }

  updateManualAccount(id: string, body: Record<string, unknown>, today: string): ManualAccount | null {
    const existing = this.#getManualAccount(id);
    if (!existing) return null;
    const v = validate(body, existing);
    this.#checkMortgageOfHome(v, existing.private_from !== null);
    const kindKey = v.kind ?? existing.manual_kind;
    const kind: Pick<ManualAccountFields, 'type' | 'subtype'> & { debt?: boolean } = isManualKind(kindKey)
      ? MANUAL_KINDS[kindKey]
      : { type: existing.type, subtype: existing.subtype };
    const balance = v.balance ?? existing.balance_current;
    this.#accountStore.updateManualAccount(id, {
      name: v.name ?? existing.name,
      type: kind.type,
      subtype: kind.subtype,
      balance_current: balance,
      balance_available: kind.type === 'depository' ? balance : null,
      interest_rate: kind.debt ? (v.interest_rate !== undefined ? v.interest_rate : existing.interest_rate) : null,
      min_payment: kind.debt ? (v.min_payment !== undefined ? v.min_payment : existing.min_payment) : null,
      note: v.note !== undefined ? v.note : existing.note,
    });
    const balanceChanged = v.balance !== undefined && Math.abs(v.balance - (existing.balance_current ?? 0)) > 0.004;
    this.#afterMortgageSave(id, kindKey, v, today, balanceChanged || existing.manual_kind !== kindKey);
    this.#afterHomeSave(id, kindKey, v);
    return this.#getManualAccount(id);
  }

  deleteManualAccount(id: string): boolean {
    const account = this.#getManualAccount(id);
    if (!account) return false;
    this.#transactionRunner.runInTransaction(() => {
      this.#formerAccountService.keepSharedHistory(account);
      this.#accountStore.deleteManualAccount(id);
      // Money that paid someone back may have gone with it.
      this.#sharedCostService.fitSharesToCharges();
    });
    return true;
  }

  // Interest rate and minimum payment for any card or loan, linked or manual.
  // Plaid doesn't give these for every account, so you can enter them.
  updateDebtTerms(id: string, body: Record<string, unknown>): AccountRow | null {
    const accounts = this.#accountStore;
    const account = accounts.getAccountById(id);
    if (!account) return null;
    if (!isDebt(account)) throw new HttpError(400, 'Only cards and loans have an interest rate here');
    const rate = body.interest_rate !== undefined ? toNumberOrNull(body.interest_rate) : account.interest_rate;
    const min = body.min_payment !== undefined ? toNumberOrNull(body.min_payment) : account.min_payment;
    for (const v of [rate, min]) {
      if (v !== null && (!Number.isFinite(v) || v < 0)) throw new HttpError(400, 'Values must be 0 or more');
    }
    accounts.setDebtTerms(id, rate, min);
    return accounts.getAccountById(id) ?? null;
  }

  // ---- What the Accounts screen does --------------------------------------------
  // Saving or removing an account changes net worth, so today's point is recorded
  // again. A home with automatic updates on gets its first estimate as soon as
  // it's saved (only when one is due, so re-saving doesn't use up requests).

  /** The kinds you can add, your accounts, and what a home can be. */
  getManualAccountsOverview(viewerId: number): ManualAccountsOverview {
    return {
      kinds: Object.entries(MANUAL_KINDS).map(([id, k]: [string, { label: string; debt?: boolean }]) => ({
        id,
        label: k.label,
        debt: Boolean(k.debt),
      })),
      accounts: this.getManualAccounts(viewerId),
      property_types: PROPERTY_TYPES,
      home_value_auto: this.#homeValueService.hasHomeValueLookups(),
    };
  }

  async #refreshIfHome(account: ManualAccount | null, today: string): Promise<ManualAccount | null> {
    if (account?.manual_kind !== 'property' || !account.auto_update) return account;
    await this.#homeValueService.refreshHomeValues(today);
    return this.#getManualAccount(account.account_id) ?? account;
  }

  async addManualAccount(
    body: Record<string, unknown>,
    today: string,
    addedBy: number,
    onlyMe = false,
  ): Promise<ManualAccount | null> {
    const account = await this.#refreshIfHome(this.createManualAccount(body, today, addedBy, onlyMe), today);
    this.#netWorthService.recordNetWorth(today);
    return account;
  }

  /** The changed account, or null when there is no such account. */
  async changeManualAccount(id: string, body: Record<string, unknown>, today: string): Promise<ManualAccount | null> {
    const account = await this.#refreshIfHome(this.updateManualAccount(id, body, today), today);
    if (!account) return null;
    this.#netWorthService.recordNetWorth(today);
    return account;
  }

  /** False when there is no such account. */
  removeManualAccount(id: string, today: string): boolean {
    if (!this.deleteManualAccount(id)) return false;
    this.#netWorthService.recordNetWorth(today);
    return true;
  }
}
