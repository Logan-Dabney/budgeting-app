// Accounts you keep up to date yourself: cash, a car or home, crypto, a
// personal loan and so on. They live in the same accounts table as linked
// accounts (under one item with kind 'manual'), so net worth and the debt
// planner include them without special cases.
import { randomUUID } from 'node:crypto';
import { setManualMortgageAnchor, setManualMortgageOptions, updateManualMortgages } from './mortgage.ts';
import { saveHomeDetails, refreshHomeValues, PROPERTY_TYPES } from '../home/homevalue.ts';
import { recordNetWorth } from '../insights/networth.ts';
import { HttpError } from '../../utils/http-errors.ts';
import type { Data } from '../../db/index.ts';
import type { IRentCastClient } from '../../clients/rentcast/interfaces/rentcast-client.ts';

export const MANUAL_ITEM_ID = 'manual';

export const MANUAL_KINDS = {
  cash: { label: 'Cash', type: 'depository', subtype: 'cash' },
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

const kindOf = (account) =>
  Object.entries(MANUAL_KINDS).find(([, k]) => k.type === account.type && k.subtype === account.subtype)?.[0] ?? null;

export function isDebt(account) {
  return account.type === 'credit' || account.type === 'loan';
}

function ensureManualItem(data: Data) {
  data.links.insertManualLinkIfMissing(MANUAL_ITEM_ID);
}

const numOrNull = (v) => (v === '' || v == null ? null : Number(v));

/** What validate() accepted from a request body; a missing key means "leave it alone". */
type ManualFields = {
  name?: string;
  kind?: string;
  balance?: number;
  interest_rate?: number | null;
  min_payment?: number | null;
  note?: string | null;
  escrowMonthly?: number | null;
  paymentMatch?: string | null;
  address?: string | null;
  propertyType?: string | null;
  autoUpdate?: boolean;
  details?: Record<string, number | null>;
  mortgageAccountId?: string | null;
};

function validate(body, existing) {
  const out: ManualFields = {};
  if (body.name !== undefined || !existing) {
    if (!String(body.name ?? '').trim()) throw new HttpError(400, 'name is required');
    out.name = String(body.name).trim();
  }
  if (body.kind !== undefined || !existing) {
    if (!MANUAL_KINDS[body.kind]) throw new HttpError(400, 'Unknown account kind');
    out.kind = body.kind;
  }
  if (body.balance !== undefined || !existing) {
    const balance = Number(body.balance);
    if (!Number.isFinite(balance) || balance < 0) {
      throw new HttpError(400, 'balance must be 0 or more (enter what you owe as a positive number)');
    }
    out.balance = balance;
  }
  for (const key of ['interest_rate', 'min_payment']) {
    if (body[key] === undefined) continue;
    const v = numOrNull(body[key]);
    if (v !== null && (!Number.isFinite(v) || v < 0)) throw new HttpError(400, `${key} must be 0 or more`);
    out[key] = v;
  }
  if (body.note !== undefined) out.note = body.note ? String(body.note).slice(0, 500) : null;
  // Mortgages only: how much of each payment is escrow, and how the payment
  // reads on your bank statement (to pick it out when you have two).
  if (body.escrow_monthly !== undefined) {
    const v = numOrNull(body.escrow_monthly);
    if (v !== null && (!Number.isFinite(v) || v < 0)) throw new HttpError(400, 'escrow_monthly must be 0 or more');
    out.escrowMonthly = v;
  }
  if (body.payment_match !== undefined) out.paymentMatch = body.payment_match ? String(body.payment_match) : null;
  // Homes only: the address for automatic value estimates.
  if (body.address !== undefined) out.address = body.address ? String(body.address).trim().slice(0, 200) || null : null;
  if (body.property_type !== undefined) {
    if (body.property_type && !PROPERTY_TYPES.includes(body.property_type)) {
      throw new HttpError(400, 'Unknown property type');
    }
    out.propertyType = body.property_type || null;
  }
  if (body.auto_update !== undefined) out.autoUpdate = Boolean(body.auto_update);
  const limits = { bedrooms: 50, bathrooms: 50, square_footage: 100000 };
  for (const [key, max] of Object.entries(limits)) {
    if (body[key] === undefined) continue;
    const v = numOrNull(body[key]);
    if (v !== null && (!Number.isFinite(v) || v < 0 || v > max))
      throw new HttpError(400, `${key.replace('_', ' ')} doesn't look right`);
    (out.details ??= {})[key] = v;
  }
  if (body.mortgage_account_id !== undefined) out.mortgageAccountId = body.mortgage_account_id || null;
  if (out.autoUpdate && !(out.address ?? existing?.address)) {
    throw new HttpError(400, 'Add the address so the value can update itself');
  }
  return out;
}

export function listManualAccounts(data: Data) {
  return data.reports.accounts.getManualAccountsByName().map((a) => ({ ...a, manual_kind: kindOf(a) }));
}

// A mortgage you add keeps itself current: the balance you enter today is the
// starting point, and each mortgage payment after today brings it down.
function afterMortgageSave(data: Data, id, kindKey, v, today, balanceChanged) {
  if (kindKey !== 'mortgage') {
    data.mortgageDetails.deleteMortgageDetails(id);
    return;
  }
  const opts = { escrowMonthly: v.escrowMonthly, paymentMatch: v.paymentMatch };
  const anchored = data.mortgageDetails.getMortgageDetails(id)?.anchor_date;
  if (balanceChanged || !anchored) {
    const balance = data.accounts.getAccountById(id).balance_current;
    setManualMortgageAnchor(data, id, balance, today, opts);
  } else {
    setManualMortgageOptions(data, id, opts);
  }
  updateManualMortgages(data);
}

function afterHomeSave(data: Data, id, kindKey, v) {
  if (kindKey !== 'property') {
    data.homeValues.deleteHomeValue(id);
    return;
  }
  saveHomeDetails(data, id, {
    address: v.address,
    propertyType: v.propertyType,
    autoUpdate: v.autoUpdate,
    mortgageAccountId: v.mortgageAccountId,
    details: v.details,
  });
}

export function createManualAccount(data: Data, body, today = new Date().toISOString().slice(0, 10)) {
  const v = validate(body, null);
  ensureManualItem(data);
  const kind = MANUAL_KINDS[v.kind];
  const id = `manual-${randomUUID()}`;
  data.accounts.insertManualAccount(id, MANUAL_ITEM_ID, {
    name: v.name,
    type: kind.type,
    subtype: kind.subtype,
    balance_current: v.balance,
    balance_available: kind.type === 'depository' ? v.balance : null,
    interest_rate: kind.debt ? (v.interest_rate ?? null) : null,
    min_payment: kind.debt ? (v.min_payment ?? null) : null,
    note: v.note ?? null,
  });
  afterMortgageSave(data, id, v.kind, v, today, true);
  afterHomeSave(data, id, v.kind, v);
  return getManual(data, id);
}

function getManual(data: Data, id) {
  const a = data.reports.accounts.getManualAccountById(id);
  return a ? { ...a, manual_kind: kindOf(a) } : null;
}

export function updateManualAccount(data: Data, id, body, today = new Date().toISOString().slice(0, 10)) {
  const existing = getManual(data, id);
  if (!existing) return null;
  const v = validate(body, existing);
  const kindKey = v.kind ?? existing.manual_kind;
  const kind = MANUAL_KINDS[kindKey] ?? { type: existing.type, subtype: existing.subtype };
  const balance = v.balance ?? existing.balance_current;
  data.accounts.updateManualAccount(id, {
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
  afterMortgageSave(data, id, kindKey, v, today, balanceChanged || existing.manual_kind !== kindKey);
  afterHomeSave(data, id, kindKey, v);
  return getManual(data, id);
}

export function deleteManualAccount(data: Data, id) {
  return data.accounts.deleteManualAccount(id) > 0;
}

// Interest rate and minimum payment for any card or loan, linked or manual.
// Plaid doesn't give these for every account, so you can enter them.
export function updateDebtTerms(data: Data, id, body) {
  const { accounts } = data;
  const account = accounts.getAccountById(id);
  if (!account) return null;
  if (!isDebt(account)) throw new HttpError(400, 'Only cards and loans have an interest rate here');
  const rate = body.interest_rate !== undefined ? numOrNull(body.interest_rate) : account.interest_rate;
  const min = body.min_payment !== undefined ? numOrNull(body.min_payment) : account.min_payment;
  for (const v of [rate, min]) {
    if (v !== null && (!Number.isFinite(v) || v < 0)) throw new HttpError(400, 'Values must be 0 or more');
  }
  accounts.setDebtTerms(id, rate, min);
  return accounts.getAccountById(id);
}

// ---- What the Accounts screen does --------------------------------------------
// Saving or removing an account changes net worth, so today's point is recorded
// again. A home with automatic updates on gets its first estimate as soon as
// it's saved (only when one is due, so re-saving doesn't use up requests).

/** How home values are looked up: the RentCast client (null without a key), today and the monthly cap. */
export interface HomeValueOptions {
  rentcast: IRentCastClient | null;
  today: string;
  limit?: number;
}

/** The kinds you can add, your accounts, and what a home can be. */
export function manualAccountsOverview(data: Data, { homeValueAuto }: { homeValueAuto: boolean }) {
  return {
    kinds: Object.entries(MANUAL_KINDS).map(([id, k]: [string, { label: string; debt?: boolean }]) => ({
      id,
      label: k.label,
      debt: Boolean(k.debt),
    })),
    accounts: listManualAccounts(data),
    property_types: PROPERTY_TYPES,
    home_value_auto: homeValueAuto,
  };
}

async function refreshIfHome(data: Data, account, { rentcast, today, limit }: HomeValueOptions) {
  if (account?.manual_kind !== 'property' || !account.auto_update) return account;
  await refreshHomeValues(data, { rentcast, today, limit });
  return listManualAccounts(data).find((a) => a.account_id === account.account_id) ?? account;
}

export async function addManualAccount(data: Data, body, homes: HomeValueOptions) {
  const account = await refreshIfHome(data, createManualAccount(data, body, homes.today), homes);
  recordNetWorth(data, homes.today);
  return account;
}

/** The changed account, or null when there is no such account. */
export async function changeManualAccount(data: Data, id, body, homes: HomeValueOptions) {
  const account = await refreshIfHome(data, updateManualAccount(data, id, body, homes.today), homes);
  if (!account) return null;
  recordNetWorth(data, homes.today);
  return account;
}

/** False when there is no such account. */
export function removeManualAccount(data: Data, id, today) {
  if (!deleteManualAccount(data, id)) return false;
  recordNetWorth(data, today);
  return true;
}
