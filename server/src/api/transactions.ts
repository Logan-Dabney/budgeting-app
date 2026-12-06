import express from 'express';
import { categorizeAll, rulePatternFor, saveRule, ruleFields } from '../domains/transactions/categorize.ts';
import { listTransactions } from '../domains/transactions/transactions.ts';
import {
  addReceipt,
  getReceipt,
  deleteReceipt,
  listReceipts,
  MAX_RECEIPT_BYTES,
  RECEIPT_TYPES,
} from '../domains/transactions/receipts.ts';
import { getSplits, saveSplits, setSplitTaxTag } from '../domains/transactions/splits.ts';
import { setTransactionFund, fundLabels, checkFundId } from '../domains/funds/funds.ts';

// Transactions: the list, changing a category or fund, splits and receipt photos.
export default function transactionsRoutes({ data, today }) {
  const router = express.Router();
  const { read, categorize, funds, splits } = data.transactions;
  const categories = data.categories;

  router.get('/transactions', (req, res) => res.json(listTransactions(data, req.query)));

  // Change one transaction's category. With remember: true, also create a
  // rule so future transactions from the same merchant land there too
  // (apply_past: false keeps past ones where they are). Without it, the reply
  // says how many other transactions from the merchant sit elsewhere, so the
  // app can offer a rule.
  router.patch('/transactions/:id', async (req, res) => {
    const txn = read.byId(req.params.id);
    if (!txn) return res.status(404).json({ error: 'Not found' });
    const { category_id: categoryId, remember, apply_past: applyPast } = req.body || {};
    let rule = null;
    let offer = null;
    if (categoryId !== null && !categories.read.exists(Number(categoryId))) {
      return res.status(400).json({ error: 'Unknown category' });
    }
    // The category, splits, rule and re-sort are saved together or not at all.
    data.transaction(() => {
      if (categoryId === null) {
        // Back to automatic.
        categorize.release(txn.transaction_id);
        categorizeAll(data);
      } else {
        categorize.pick(Number(categoryId), txn.transaction_id);
        // One category for the whole thing replaces a split.
        splits.clear(txn.transaction_id);
        const pattern = rulePatternFor(txn);
        if (remember && pattern) {
          const id = saveRule(
            data,
            ruleFields({ pattern, category_id: categoryId, apply_past: applyPast !== false }, {}, today()),
          );
          rule = { id, pattern, recategorized: categorizeAll(data) };
        } else if (pattern) {
          const others = categorize.countOthers(txn.transaction_id, Number(categoryId), pattern);
          offer = { pattern, category_id: Number(categoryId), others };
        }
      }
    });
    res.json({
      ...read.withCategory(txn.transaction_id),
      splits: getSplits(data, txn.transaction_id),
      rule,
      offer,
    });
  });

  // Split one transaction across categories. splits: [{ category_id, amount,
  // note?, tax_tag? }] adding up to the transaction's amount; [] un-splits it.
  router.put('/transactions/:id/splits', async (req, res) => {
    const splits = saveSplits(data, req.params.id, req.body?.splits);
    res.json({ transaction_id: req.params.id, splits });
  });
  // Which sinking fund paid for this. fund_id: a fund or group, null = none,
  // 'auto' = let auto-rules decide. remember: true also makes the merchant's
  // rule (or a new one) send future ones to the same fund.
  router.put('/transactions/:id/fund', async (req, res) => {
    const txn = read.byId(req.params.id);
    if (!txn) return res.status(404).json({ error: 'Not found' });
    const fundId = req.body?.fund_id === 'auto' ? 'auto' : checkFundId(data, req.body?.fund_id);
    let rule = null;
    const pattern = rulePatternFor(txn);
    const out = data.transaction(() => {
      const saved = setTransactionFund(data, txn.transaction_id, fundId);
      if (req.body?.remember && fundId != null && fundId !== 'auto' && pattern) {
        // Reuse the merchant's plain rule if there is one, so its category and start day stay.
        const existing = categories.rules.plainFor(pattern);
        let id;
        if (existing) {
          categories.rules.setFund(fundId, existing.id);
          id = existing.id;
        } else {
          id = saveRule(
            data,
            ruleFields(
              { pattern, category_id: txn.category_id, fund_id: fundId, apply_past: req.body.apply_past !== false },
              {},
              today(),
            ),
          );
        }
        const before = funds.countIn(fundId);
        categorizeAll(data);
        rule = {
          id,
          pattern,
          moved: funds.countIn(fundId) - before,
        };
      }
      return saved;
    });
    res.json({
      transaction_id: txn.transaction_id,
      ...out,
      fund: out.fund_id ? fundLabels(data).get(out.fund_id)?.label : null,
      rule,
    });
  });

  router.put('/transactions/:id/splits/:splitId/tax', async (req, res) => {
    setSplitTaxTag(data, req.params.id, req.params.splitId, req.body?.tag ?? null);
    res.json({ ok: true });
  });

  // ---- Receipt photos -------------------------------------------------------
  // The app uploads the shrunk photo as the raw request body. Photos are only
  // ever served to a signed-in app (the guard above covers every /api route),
  // and never cached by the browser on disk.

  router.get('/transactions/:id/receipts', (req, res) => res.json(listReceipts(data, req.params.id)));

  router.post(
    '/transactions/:id/receipts',
    express.raw({ type: RECEIPT_TYPES, limit: MAX_RECEIPT_BYTES }),
    async (req, res) => {
      res.status(201).json(addReceipt(data, req.params.id, Buffer.isBuffer(req.body) ? req.body : null));
    },
  );

  router.get('/receipts/:id', (req, res) => {
    const receipt = getReceipt(data, req.params.id);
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
    if (!deleteReceipt(data, req.params.id)) return res.status(404).json({ error: 'Not found' });
    res.json({ removed: Number(req.params.id) });
  });

  return router;
}
