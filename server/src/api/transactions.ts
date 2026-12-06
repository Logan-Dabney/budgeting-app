import express from 'express';
import { changeCategory, changeFund } from '../domains/transactions/edit.ts';
import { listTransactions } from '../domains/transactions/transactions.ts';
import {
  addReceipt,
  getReceipt,
  deleteReceipt,
  listReceipts,
  MAX_RECEIPT_BYTES,
  RECEIPT_TYPES,
} from '../domains/transactions/receipts.ts';
import { saveSplits, setSplitTaxTag } from '../domains/transactions/splits.ts';

// Transactions: the list, changing a category or fund, splits and receipt photos.
export default function transactionsRoutes({ data, today }) {
  const router = express.Router();

  router.get('/transactions', (req, res) => res.json(listTransactions(data, req.query)));

  // Change one transaction's category, or the fund that paid for it (see domains/transactions/edit.ts).
  router.patch('/transactions/:id', async (req, res) => {
    res.json(changeCategory(data, req.params.id, req.body, today()));
  });

  // Split one transaction across categories. splits: [{ category_id, amount,
  // note?, tax_tag? }] adding up to the transaction's amount; [] un-splits it.
  router.put('/transactions/:id/splits', async (req, res) => {
    const splits = saveSplits(data, req.params.id, req.body?.splits);
    res.json({ transaction_id: req.params.id, splits });
  });

  router.put('/transactions/:id/fund', async (req, res) => {
    res.json(changeFund(data, req.params.id, req.body, today()));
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
