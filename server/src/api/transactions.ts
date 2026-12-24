import express from 'express';
import type { Request, Response } from 'express';
import { getSignedInPerson } from './middleware/auth.ts';
import { guardIds } from './middleware/access.ts';
import { isObject } from '../utils/values.ts';
import { notFound } from '../utils/http-errors.ts';
import { MAX_RECEIPT_BYTES, RECEIPT_TYPES } from '../domains/transactions/receipt-service.ts';
import type { ITransactionService } from '../domains/transactions/interfaces/transaction-service.ts';
import type { ISplitService } from '../domains/transactions/interfaces/split-service.ts';
import type { IReceiptService } from '../domains/transactions/interfaces/receipt-service.ts';
import type { IReadonlyReceiptStore } from '../db/interfaces/receipt-store.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';
import type { IReadonlyAccessService } from '../domains/household/interfaces/access-service.ts';

// Transactions: the list, changing a category, fund, note, name or hidden, splits and receipt photos.
export default function transactionsRoutes({
  accessService,
  transactionService,
  splitService,
  receiptService,
  readonlyReceiptStore,
  dateService,
}: {
  accessService: IReadonlyAccessService;
  transactionService: ITransactionService;
  splitService: ISplitService;
  receiptService: IReceiptService;
  readonlyReceiptStore: IReadonlyReceiptStore;
  dateService: IReadonlyDateService;
}) {
  const router = express.Router();
  guardIds(router, accessService);

  // The lists in a body (ids, or transactions with their transaction_id), as the paths' ids.
  const readSeen = (req: Request, res: Response): Record<string, unknown> | undefined => {
    if (!isObject(req.body)) return undefined;
    const me = getSignedInPerson(res).id;
    const { ids, transactions } = req.body;
    return {
      ...req.body,
      ids: accessService.getSeenTransactionIds(ids, me),
      transactions: accessService.withSeenTransactions(transactions, me),
    };
  };

  router.get('/transactions', (req, res) =>
    res.json(transactionService.getTransactions(req.query, getSignedInPerson(res).id)),
  );

  // The categories the app picked that you haven't checked: how many (the list is GET /transactions with
  // to_check), and saying which are right (see setCheckedCategories).
  router.get('/transactions/to-check', (req, res) =>
    res.json(transactionService.getMonthsToCheck(dateService.getCurrentMonth(), getSignedInPerson(res).id)),
  );
  router.put('/transactions/checked', (req, res) =>
    res.json(transactionService.setCheckedCategories(readSeen(req, res))),
  );

  // The first month with a transaction: how far back the app's month arrows go.
  router.get('/first-month', (req, res) =>
    res.json({ month: transactionService.getFirstMonth(dateService.getCurrentMonth(), getSignedInPerson(res).id) }),
  );

  // Change one transaction's category, or the fund that paid for it (see
  // domains/transactions/transaction-service.ts).
  router.patch('/transactions/:transactionId', async (req, res) => {
    res.json(transactionService.changeTransactionCategory(req.params.transactionId, req.body, dateService.getToday()));
  });

  // Change several at once, and undo that (see changeTransactions).
  router.patch('/transactions', (req, res) =>
    res.json(transactionService.changeTransactions(readSeen(req, res), getSignedInPerson(res).id)),
  );
  router.post('/transactions/restore', (req, res) =>
    res.json(transactionService.restoreTransactions(readSeen(req, res), getSignedInPerson(res).id)),
  );

  // Split one transaction across categories. splits: [{ category_id, amount,
  // note?, tax_tag?, fund_id?, id?, owed_by? }] adding up to the transaction's amount; [] un-splits
  // it. removed_owed: the ids of parts someone owed you that are meant to go (see saveSplits).
  router.put('/transactions/:transactionId/splits', async (req, res) => {
    const saved = splitService.saveSplits(req.params.transactionId, req.body?.splits, {
      removedOwed: req.body?.removed_owed,
    });
    res.json({ transaction_id: req.params.transactionId, splits: saved });
  });

  // Your note, your name for it and hidden ("don't count this"); see changeTransactionDetails.
  router.patch('/transactions/:transactionId/details', async (req, res) => {
    res.json(transactionService.changeTransactionDetails(req.params.transactionId, req.body));
  });

  router.put('/transactions/:transactionId/fund', async (req, res) => {
    res.json(transactionService.changeTransactionFund(req.params.transactionId, req.body, dateService.getToday()));
  });

  router.put('/transactions/:transactionId/splits/:splitId/tax', async (req, res) => {
    splitService.setSplitTaxTag(req.params.transactionId, req.params.splitId, req.body?.tag ?? null);
    res.json({ ok: true });
  });

  // ---- Receipt photos -------------------------------------------------------
  // The app uploads the shrunk photo as the raw request body. Photos are only
  // ever served to a signed-in app (the guard above covers every /api route),
  // and never cached by the browser on disk.

  router.get('/transactions/:transactionId/receipts', (req, res) =>
    res.json(readonlyReceiptStore.getReceiptsForTransaction(req.params.transactionId)),
  );

  router.post(
    '/transactions/:transactionId/receipts',
    express.raw({ type: RECEIPT_TYPES, limit: MAX_RECEIPT_BYTES }),
    async (req, res) => {
      res
        .status(201)
        .json(receiptService.addReceipt(req.params.transactionId, Buffer.isBuffer(req.body) ? req.body : null));
    },
  );

  router.get('/receipts/:receiptId', (req, res) => {
    const receipt = readonlyReceiptStore.getReceiptPhoto(Number(req.params.receiptId));
    if (!receipt) return res.status(404).json({ error: 'Not found' });
    res.set({
      'Content-Type': receipt.mime,
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(Buffer.from(receipt.data));
  });

  router.delete('/receipts/:receiptId', (req, res) => {
    if (!receiptService.deleteReceipt(req.params.receiptId)) return res.status(404).json({ error: 'Not found' });
    res.json({ removed: Number(req.params.receiptId) });
  });

  // Undo a delete, for a few minutes after it.
  router.post('/receipts/:receiptId/restore', (req, res) => {
    if (!receiptService.restoreReceipt(req.params.receiptId)) throw notFound('That photo is gone');
    res.json({ restored: Number(req.params.receiptId) });
  });

  return router;
}
