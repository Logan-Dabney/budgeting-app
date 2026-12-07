import express from 'express';
import type { Data } from '../db/index.ts';
import { taxSummary, saveTaxSettings, tagTransaction, taxCsv } from '../domains/taxes/taxes.ts';
import { badRequest } from '../utils/http-errors.ts';

// The tax helper.
export default function taxesRoutes({ data, today }: { data: Data; today: () => string }) {
  const router = express.Router();

  const taxYear = (req) => {
    const y = Number(req.query.year || req.params.year || today().slice(0, 4));
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw badRequest('Pick a year');
    return y;
  };
  router.get('/taxes', async (req, res) => res.json(taxSummary(data, taxYear(req), today())));
  router.put('/taxes/:year', async (req, res) => {
    const year = taxYear(req);
    saveTaxSettings(data, year, req.body || {});
    res.json(taxSummary(data, year, today()));
  });
  router.get('/taxes/:year/export.csv', async (req, res) => {
    const year = taxYear(req);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="taxes-${year}.csv"`);
    res.send(taxCsv(taxSummary(data, year, today())));
  });
  // tag: a tax tag id, 'none' (not tax-related), or null (let the app decide).
  router.put('/transactions/:id/tax', async (req, res) => {
    tagTransaction(data, req.params.id, req.body?.tag ?? null);
    res.json({ ok: true });
  });

  // Off-server backups: status, and "Back up now".

  return router;
}
