import express from 'express';
import { categorizeAll, rulePatternFor, saveRule, ruleFields } from '../categories.js';
import { transaction } from '../db/index.ts';
import { listTransactions } from '../transactions.js';
import { addReceipt, getReceipt, deleteReceipt, listReceipts, MAX_RECEIPT_BYTES, RECEIPT_TYPES } from '../receipts.js';
import { getSplits, saveSplits, setSplitTaxTag } from '../splits.js';
import { setTransactionFund, fundLabels, checkFundId } from '../funds.js';

// Transactions: the list, changing a category or fund, splits and receipt photos.
export default function transactionsRoutes({ db, today }) {
  const router = express.Router();

  router.get('/transactions', (req, res) => res.json(listTransactions(db, req.query)));

  // Change one transaction's category. With remember: true, also create a
  // rule so future transactions from the same merchant land there too
  // (apply_past: false keeps past ones where they are). Without it, the reply
  // says how many other transactions from the merchant sit elsewhere, so the
  // app can offer a rule.
  router.patch('/transactions/:id', async (req, res) => {
    const txn = db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(req.params.id);
    if (!txn) return res.status(404).json({ error: 'Not found' });
    const { category_id: categoryId, remember, apply_past: applyPast } = req.body || {};
    let rule = null;
    let offer = null;
    if (categoryId !== null && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(Number(categoryId))) {
      return res.status(400).json({ error: 'Unknown category' });
    }
    // The category, splits, rule and re-sort are saved together or not at all.
    transaction(db, () => {
      if (categoryId === null) {
        // Back to automatic.
        db.prepare('UPDATE transactions SET category_source = NULL WHERE transaction_id = ?').run(txn.transaction_id);
        categorizeAll(db);
      } else {
        db.prepare("UPDATE transactions SET category_id = ?, category_source = 'user' WHERE transaction_id = ?").run(
          Number(categoryId),
          txn.transaction_id,
        );
        // One category for the whole thing replaces a split.
        db.prepare('DELETE FROM transaction_splits WHERE transaction_id = ?').run(txn.transaction_id);
        const pattern = rulePatternFor(txn);
        if (remember && pattern) {
          const id = saveRule(
            db,
            ruleFields({ pattern, category_id: categoryId, apply_past: applyPast !== false }, {}, today()),
          );
          rule = { id, pattern, recategorized: categorizeAll(db) };
        } else if (pattern) {
          const others = db
            .prepare(
              `SELECT COUNT(*) AS n FROM transactions
            WHERE transaction_id != ? AND category_source IS NOT 'user' AND (category_id IS NOT ?)
              AND instr(lower(COALESCE(merchant_name, '') || ' ' || name), lower(?)) > 0`,
            )
            .get(txn.transaction_id, Number(categoryId), pattern).n;
          offer = { pattern, category_id: Number(categoryId), others };
        }
      }
    });
    res.json({
      ...db
        .prepare(
          `
        SELECT t.*, c.name AS category FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        WHERE transaction_id = ?`,
        )
        .get(txn.transaction_id),
      splits: getSplits(db, txn.transaction_id),
      rule,
      offer,
    });
  });

  // Split one transaction across categories. splits: [{ category_id, amount,
  // note?, tax_tag? }] adding up to the transaction's amount; [] un-splits it.
  router.put('/transactions/:id/splits', async (req, res) => {
    const splits = saveSplits(db, req.params.id, req.body?.splits);
    res.json({ transaction_id: req.params.id, splits });
  });
  // Which sinking fund paid for this. fund_id: a fund or group, null = none,
  // 'auto' = let auto-rules decide. remember: true also makes the merchant's
  // rule (or a new one) send future ones to the same fund.
  router.put('/transactions/:id/fund', async (req, res) => {
    const txn = db.prepare('SELECT * FROM transactions WHERE transaction_id = ?').get(req.params.id);
    if (!txn) return res.status(404).json({ error: 'Not found' });
    const fundId = req.body?.fund_id === 'auto' ? 'auto' : checkFundId(db, req.body?.fund_id);
    let rule = null;
    const pattern = rulePatternFor(txn);
    const out = transaction(db, () => {
      const saved = setTransactionFund(db, txn.transaction_id, fundId);
      if (req.body?.remember && fundId != null && fundId !== 'auto' && pattern) {
        // Reuse the merchant's plain rule if there is one, so its category and start day stay.
        const existing = db
          .prepare(`SELECT * FROM rules WHERE lower(pattern) = lower(?) AND min_amount IS NULL AND max_amount IS NULL`)
          .get(pattern);
        let id;
        if (existing) {
          db.prepare('UPDATE rules SET fund_id = ? WHERE id = ?').run(fundId, existing.id);
          id = existing.id;
        } else {
          id = saveRule(
            db,
            ruleFields(
              { pattern, category_id: txn.category_id, fund_id: fundId, apply_past: req.body.apply_past !== false },
              {},
              today(),
            ),
          );
        }
        const before = db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE fund_id IS ?').get(fundId).n;
        categorizeAll(db);
        rule = {
          id,
          pattern,
          moved: db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE fund_id IS ?').get(fundId).n - before,
        };
      }
      return saved;
    });
    res.json({
      transaction_id: txn.transaction_id,
      ...out,
      fund: out.fund_id ? fundLabels(db).get(out.fund_id)?.label : null,
      rule,
    });
  });

  router.put('/transactions/:id/splits/:splitId/tax', async (req, res) => {
    setSplitTaxTag(db, req.params.id, req.params.splitId, req.body?.tag ?? null);
    res.json({ ok: true });
  });

  // ---- Receipt photos -------------------------------------------------------
  // The app uploads the shrunk photo as the raw request body. Photos are only
  // ever served to a signed-in app (the guard above covers every /api route),
  // and never cached by the browser on disk.

  router.get('/transactions/:id/receipts', (req, res) => res.json(listReceipts(db, req.params.id)));

  router.post(
    '/transactions/:id/receipts',
    express.raw({ type: RECEIPT_TYPES, limit: MAX_RECEIPT_BYTES }),
    async (req, res) => {
      res.status(201).json(addReceipt(db, req.params.id, Buffer.isBuffer(req.body) ? req.body : null));
    },
  );

  router.get('/receipts/:id', (req, res) => {
    const receipt = getReceipt(db, req.params.id);
    if (!receipt) return res.status(404).json({ error: 'Not found' });
    res.set({
      'Content-Type': receipt.mime,
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(Buffer.from(receipt.data));
  });

  router.delete('/receipts/:id', (req, res) => {
    if (!deleteReceipt(db, req.params.id)) return res.status(404).json({ error: 'Not found' });
    res.json({ removed: Number(req.params.id) });
  });

  return router;
}
