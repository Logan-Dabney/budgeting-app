// Split transactions: one charge counted across several categories (a Target
// run that's part groceries, part household, part a gift). The parts always
// add up to the transaction's amount. Everything that counts spending by
// category reads the transaction_lines view (see db/schema.ts), which turns a split
// transaction into one row per part.
import { isTaxTag } from './taxes.js';
import { checkFundId } from './funds.js';
import { HttpError } from './errors.js';

const cents = (n) => Math.round(Number(n) * 100);
const fromCents = (c) => c / 100;
const badRequest = (message) => new HttpError(400, message);

/** The parts of a transaction, in order, with their category names. Empty if it isn't split. */
export function getSplits(db, transactionId) {
  return db
    .prepare(
      `
    SELECT s.id, s.category_id, c.name AS category, c.kind AS category_kind, s.amount, s.note, s.tax_tag, s.fund_id
    FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
    WHERE s.transaction_id = ? ORDER BY s.sort_order, s.id`,
    )
    .all(transactionId);
}

/** Parts for many transactions at once: Map of transaction_id -> parts. */
export function splitsFor(db, transactionIds) {
  const out = new Map();
  if (!transactionIds.length) return out;
  const rows = db
    .prepare(
      `
    SELECT s.transaction_id, s.id, s.category_id, c.name AS category, c.kind AS category_kind, s.amount, s.note, s.tax_tag, s.fund_id
    FROM transaction_splits s LEFT JOIN categories c ON c.id = s.category_id
    WHERE s.transaction_id IN (SELECT value FROM json_each(?)) ORDER BY s.sort_order, s.id`,
    )
    .all(JSON.stringify(transactionIds));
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
export function saveSplits(db, transactionId, parts) {
  const txn = db.prepare('SELECT amount FROM transactions WHERE transaction_id = ?').get(transactionId);
  if (!txn) throw new HttpError(404, 'Not found');
  if (!Array.isArray(parts)) throw badRequest('splits must be a list');
  if (parts.length === 0) {
    db.prepare('DELETE FROM transaction_splits WHERE transaction_id = ?').run(transactionId);
    return [];
  }
  if (parts.length < 2) throw badRequest('A split needs at least two parts');
  if (parts.length > 20) throw badRequest('A split can have at most 20 parts');
  const known = db.prepare('SELECT 1 FROM categories WHERE id = ?');
  const clean = parts.map((p) => {
    const amount = Number(p?.amount);
    if (!Number.isFinite(amount) || cents(amount) === 0) throw badRequest('Every part needs an amount');
    if (!known.get(Number(p.category_id))) throw badRequest('Every part needs a category');
    const tag = p.tax_tag ?? null;
    if (tag !== null && tag !== 'none' && !isTaxTag(tag)) throw badRequest('Unknown tax tag');
    const note = p.note == null ? null : String(p.note).trim().slice(0, 200) || null;
    return {
      category_id: Number(p.category_id),
      amount: cents(amount),
      note,
      tax_tag: tag,
      fund_id: checkFundId(db, p.fund_id),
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
  db.prepare('DELETE FROM transaction_splits WHERE transaction_id = ?').run(transactionId);
  const ins =
    db.prepare(`INSERT INTO transaction_splits (transaction_id, category_id, amount, note, tax_tag, fund_id, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  clean.forEach((p, i) => ins.run(transactionId, p.category_id, fromCents(p.amount), p.note, p.tax_tag, p.fund_id, i));
  return getSplits(db, transactionId);
}

/** Tag one part for the tax helper: a tag id, 'none', or null to use the transaction's tag. */
export function setSplitTaxTag(db, transactionId, splitId, tag) {
  if (tag !== null && tag !== undefined && tag !== '' && tag !== 'none' && !isTaxTag(tag))
    throw badRequest('Unknown tax tag');
  const r = db
    .prepare('UPDATE transaction_splits SET tax_tag = ? WHERE id = ? AND transaction_id = ?')
    .run(tag || null, Number(splitId), transactionId);
  if (!r.changes) throw new HttpError(404, 'Not found');
}

/**
 * Keep splits right after a bank sync:
 * - A pending charge that posts comes back from Plaid under a new id (the old
 *   one is removed); its split moves to the posted transaction.
 * - If the amount changed (a tip added when a restaurant charge posts), the
 *   parts are scaled to the new amount, keeping their proportions.
 * Call after the new transactions are saved and before removed ones are deleted.
 */
export function carryOverSplits(db, added = []) {
  const move = db.prepare(`UPDATE transaction_splits SET transaction_id = ?
    WHERE transaction_id = ? AND NOT EXISTS (SELECT 1 FROM transaction_splits WHERE transaction_id = ?)`);
  for (const t of added) {
    if (t.pending_transaction_id) move.run(t.transaction_id, t.pending_transaction_id, t.transaction_id);
  }
  return rebalanceSplits(db);
}

/** Scale the parts of any split whose total no longer matches its transaction. Returns how many changed. */
export function rebalanceSplits(db) {
  const off = db
    .prepare(
      `
    SELECT t.transaction_id, t.amount FROM transactions t JOIN transaction_splits s USING (transaction_id)
    GROUP BY t.transaction_id HAVING ROUND(SUM(s.amount) * 100) != ROUND(t.amount * 100)`,
    )
    .all();
  const update = db.prepare('UPDATE transaction_splits SET amount = ? WHERE id = ?');
  const drop = db.prepare('DELETE FROM transaction_splits WHERE transaction_id = ?');
  for (const t of off) {
    const parts = db
      .prepare('SELECT id, amount FROM transaction_splits WHERE transaction_id = ? ORDER BY sort_order, id')
      .all(t.transaction_id);
    const target = cents(t.amount);
    const old = parts.reduce((s, p) => s + cents(p.amount), 0);
    if (target === 0 || old === 0) {
      drop.run(t.transaction_id);
      continue;
    }
    const scaled = parts.map((p) => Math.round((cents(p.amount) * target) / old));
    // Rounding leftovers go on the biggest part.
    const biggest = scaled.reduce((bi, v, i) => (Math.abs(v) > Math.abs(scaled[bi]) ? i : bi), 0);
    scaled[biggest] += target - scaled.reduce((s, v) => s + v, 0);
    if (scaled.some((v) => v === 0)) {
      drop.run(t.transaction_id);
      continue;
    }
    parts.forEach((p, i) => update.run(fromCents(scaled[i]), p.id));
  }
  return off.length;
}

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
