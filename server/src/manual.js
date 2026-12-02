// Accounts you keep up to date yourself: cash, a car or home, crypto, a
// personal loan and so on. They live in the same accounts table as linked
// accounts (under one item with kind 'manual'), so net worth and the debt
// planner include them without special cases.
import { randomUUID } from 'node:crypto';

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
  return out;
}

export function listManualAccounts(db) {
  return db.prepare(`SELECT * FROM accounts WHERE ${IS_MANUAL} ORDER BY name`).all()
    .map((a) => ({ ...a, manual_kind: kindOf(a) }));
}

export function createManualAccount(db, body) {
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
  return getManual(db, id);
}

function getManual(db, id) {
  const a = db.prepare(`SELECT * FROM accounts WHERE account_id = ? AND ${IS_MANUAL}`).get(id);
  return a ? { ...a, manual_kind: kindOf(a) } : null;
}

export function updateManualAccount(db, id, body) {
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
