import express from 'express';
import type { IReadonlyOwedReport } from '../db/interfaces/owed-report.ts';
import type { IPaybackService } from '../domains/transactions/interfaces/payback-service.ts';
import type { IReadonlyDateService } from '../domains/dates/interfaces/date-service.ts';

// Money you're owed back. Marking a part of a charge as owed is saving its split
// (PUT /transactions/:id/splits, api/transactions.ts).
export default function owedRoutes({
  paybackService,
  owedReport,
  dateService,
}: {
  paybackService: IPaybackService;
  owedReport: IReadonlyOwedReport;
  dateService: IReadonlyDateService;
}) {
  const router = express.Router();

  // What you still expect, oldest charge first.
  router.get('/owed', (req, res) => res.json(owedReport.getOpenOwedPartsOldestFirst()));

  // Payments that may be from someone who owes you, best guess first.
  router.get('/owed/matches', (req, res) => res.json(paybackService.getPaybackMatches()));

  // A charge's payments, or the charges a payment covers.
  router.get('/transactions/:id/paybacks', (req, res) =>
    res.json(owedReport.getPaybacksOfTransactionOldestFirst(req.params.id)),
  );

  // { transaction_id, amount? } or { cash: true, amount?, paid_on? }.
  router.post('/owed/:splitId/paybacks', (req, res) => {
    res.status(201).json(paybackService.addPayback(req.params.splitId, req.body, dateService.getToday()));
  });

  router.delete('/paybacks/:id', (req, res) => {
    res.json(paybackService.deletePayback(req.params.id));
  });

  // { closed: true } stops expecting it, { closed: false } expects it again.
  router.put('/owed/:splitId/closed', (req, res) => {
    res.json(paybackService.setOwedClosed(req.params.splitId, req.body?.closed, dateService.getToday()));
  });

  return router;
}
