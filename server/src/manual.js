// Accounts you keep up to date yourself: cash, a car or home, crypto, a
// personal loan and so on. They live in the same accounts table as linked
// accounts (under one item with kind 'manual'), so net worth and the debt
// planner include them without special cases.
import { randomUUID } from 'node:crypto';
import { setManualMortgageAnchor, setManualMortgageOptions, updateManualMortgages } from './mortgage.js';
import { saveHomeDetails, PROPERTY_TYPES } from './homevalue.js';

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

const IS_MANUAL = "item_id IN (SELECT item_id FROM items WHERE kind = 'manual')";

export function isDebt(account) {
  return account.type === 'credit' || account.type === 'loan';
}

function ensureManualItem(db) {
  db.prepare(`INSERT OR IGNORE INTO items (item_id, access_token_enc, institution_name, kind)
    VALUES (?, '', 'Added by you', 'manual')`).run(MANUAL_ITEM_ID);
}

const numOrNull = (v) => (v === '' || v == null ? null : Number(v));

function validate(body, existing) {
  const out = {};
  if (body.name !== undefined || !existing) {
    if (!String(body.name ?? '').trim()) throw Object.assign(new Error('name is required'), { status: 400 });
    out.name = String(body.name).trim();
  }
  if (body.kind !== undefined || !existing) {
    if (!MANUAL_KINDS[body.kind]) throw Object.assign(new Error('Unknown account kind'), { status: 400 });
    out.kind = body.kind;
  }
  if (body.balance !== undefined || !existing) {
    const balance = Number(body.balance);
    if (!Number.isFinite(balance) || balance < 0) {
      throw Object.assign(new Error('balance must be 0 or more (enter what you owe as a positive number)'), { status: 400 });
    }
    out.balance = balance;
  }
  for (const key of ['interest_rate', 'min_payment']) {
    if (body[key] === undefined) continue;
    const v = numOrNull(body[key]);
    if (v !== null && (!Number.isFinite(v) || v < 0)) throw Object.assign(new Error(`${key} must be 0 or more`), { status: 400 });
    out[key] = v;
  }
  if (body.note !== undefined) out.note = body.note ? String(body.note).slice(0, 500) : null;
  // Mortgages only: how much of each payment is escrow, and how the payment
  // reads on your bank statement (to pick it out when you have two).
  if (body.escrow_monthly !== undefined) {
    const v = numOrNull(body.escrow_monthly);
    if (v !== null && (!Number.isFinite(v) || v < 0)) throw Object.assign(new Error('escrow_monthly must be 0 or more'), { status: 400 });
    out.escrowMonthly = v;
  }
  if (body.payment_match !== undefined) out.paymentMatch = body.payment_match ? String(body.payment_match) : null;
  // Homes only: the address for automatic value estimates.
  if (body.address !== undefined) out.address = body.address ? String(body.address).trim().slice(0, 200) || null : null;
  if (body.property_type !== undefined) {
    if (body.property_type && !PROPERTY_TYPES.includes(body.property_type)) {
      throw Object.assign(new Error('Unknown property type'), { status: 400 });
    }
    out.propertyType = body.property_type || null;
  }
  if (body.auto_update !== undefined) out.autoUpdate = Boolean(body.auto_update);
  const limits = { bedrooms: 50, bathrooms: 50, square_footage: 100000 };
  for (const [key, max] of Object.entries(limits)) {
    if (body[key] === undefined) continue;
    const v = numOrNull(body[key]);
    if (v !== null && (!Number.isFinite(v) || v < 0 || v > max)) throw Object.assign(new Error(`${key.replace('_', ' ')} doesn't look right`), { status: 400 });
    (out.details ??= {})[key] = v;
  }
  if (body.mortgage_account_id !== undefined) out.mortgageAccountId = body.mortgage_account_id || null;
  if (out.autoUpdate && !(out.address ?? existing?.address)) {
    throw Object.assign(new Error('Add the address so the value can update itself'), { status: 400 });
  }
  return out;
}

const SELECT_MANUAL = `SELECT a.*, m.escrow_monthly, m.payment_match, m.anchor_date AS balance_as_of,
    h.address, h.property_type, h.bedrooms, h.bathrooms, h.square_footage, h.auto_update, h.mortgage_account_id, h.estimated_at, h.last_error AS value_error
  FROM accounts a LEFT JOIN mortgage_details m USING (account_id) LEFT JOIN home_values h USING (account_id)`;

export function listManualAccounts(db) {
  return db.prepare(`${SELECT_MANUAL} WHERE a.${IS_MANUAL} ORDER BY a.name`).all()
    .map((a) => ({ ...a, manual_kind: kindOf(a) }));
}

// A mortgage you add keeps itself current: the balance you enter today is the
// starting point, and each mortgage payment after today brings it down.
function afterMortgageSave(db, id, kindKey, v, today, balanceChanged) {
  if (kindKey !== 'mortgage') {
    db.prepare('DELETE FROM mortgage_details WHERE account_id = ?').run(id);
    return;
  }
  const opts = { escrowMonthly: v.escrowMonthly, paymentMatch: v.paymentMatch };
  const anchored = db.prepare('SELECT anchor_date FROM mortgage_details WHERE account_id = ?').get(id)?.anchor_date;
  if (balanceChanged || !anchored) {
    const balance = db.prepare('SELECT balance_current FROM accounts WHERE account_id = ?').get(id).balance_current;
    setManualMortgageAnchor(db, id, balance, today, opts);
  } else {
    setManualMortgageOptions(db, id, opts);
  }
  updateManualMortgages(db);
}

function afterHomeSave(db, id, kindKey, v) {
  if (kindKey !== 'property') {
    db.prepare('DELETE FROM home_values WHERE account_id = ?').run(id);
    return;
  }
  saveHomeDetails(db, id, {
    address: v.address, propertyType: v.propertyType, autoUpdate: v.autoUpdate, mortgageAccountId: v.mortgageAccountId, details: v.details,
  });
}

export function createManualAccount(db, body, today = new Date().toISOString().slice(0, 10)) {
  const v = validate(body, null);
  ensureManualItem(db);
  const kind = MANUAL_KINDS[v.kind];
  const id = `manual-${randomUUID()}`;
  db.prepare(`INSERT INTO accounts (account_id, item_id, name, type, subtype, balance_current, balance_available,
      iso_currency_code, interest_rate, min_payment, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?)`)
    .run(id, MANUAL_ITEM_ID, v.name, kind.type, kind.subtype, v.balance,
      kind.type === 'depository' ? v.balance : null,
      kind.debt ? v.interest_rate ?? null : null, kind.debt ? v.min_payment ?? null : null, v.note ?? null);
  afterMortgageSave(db, id, v.kind, v, today, true);
  afterHomeSave(db, id, v.kind, v);
  return getManual(db, id);
}

function getManual(db, id) {
  const a = db.prepare(`${SELECT_MANUAL} WHERE a.account_id = ? AND a.${IS_MANUAL}`).get(id);
  return a ? { ...a, manual_kind: kindOf(a) } : null;
}

export function updateManualAccount(db, id, body, today = new Date().toISOString().slice(0, 10)) {
  const existing = getManual(db, id);
  if (!existing) return null;
  const v = validate(body, existing);
  const kindKey = v.kind ?? existing.manual_kind;
  const kind = MANUAL_KINDS[kindKey] ?? { type: existing.type, subtype: existing.subtype };
  const balance = v.balance ?? existing.balance_current;
  db.prepare(`UPDATE accounts SET name = ?, type = ?, subtype = ?, balance_current = ?, balance_available = ?,
      interest_rate = ?, min_payment = ?, note = ?, updated_at = datetime('now') WHERE account_id = ?`)
    .run(v.name ?? existing.name, kind.type, kind.subtype, balance,
      kind.type === 'depository' ? balance : null,
      kind.debt ? (v.interest_rate !== undefined ? v.interest_rate : existing.interest_rate) : null,
      kind.debt ? (v.min_payment !== undefined ? v.min_payment : existing.min_payment) : null,
      v.note !== undefined ? v.note : existing.note, id);
  const balanceChanged = v.balance !== undefined && Math.abs(v.balance - (existing.balance_current ?? 0)) > 0.004;
  afterMortgageSave(db, id, kindKey, v, today, balanceChanged || existing.manual_kind !== kindKey);
  afterHomeSave(db, id, kindKey, v);
  return getManual(db, id);
}

export function deleteManualAccount(db, id) {
  return db.prepare(`DELETE FROM accounts WHERE account_id = ? AND ${IS_MANUAL}`).run(id).changes > 0;
}

// Interest rate and minimum payment for any card or loan, linked or manual.
// Plaid doesn't give these for every account, so you can enter them.
export function updateDebtTerms(db, id, body) {
  const account = db.prepare('SELECT * FROM accounts WHERE account_id = ?').get(id);
  if (!account) return null;
  if (!isDebt(account)) throw Object.assign(new Error('Only cards and loans have an interest rate here'), { status: 400 });
  const rate = body.interest_rate !== undefined ? numOrNull(body.interest_rate) : account.interest_rate;
  const min = body.min_payment !== undefined ? numOrNull(body.min_payment) : account.min_payment;
  for (const v of [rate, min]) {
    if (v !== null && (!Number.isFinite(v) || v < 0)) throw Object.assign(new Error('Values must be 0 or more'), { status: 400 });
  }
  db.prepare('UPDATE accounts SET interest_rate = ?, min_payment = ? WHERE account_id = ?').run(rate, min, id);
  return db.prepare('SELECT * FROM accounts WHERE account_id = ?').get(id);
}
