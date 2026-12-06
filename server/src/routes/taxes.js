import express from 'express';
import { taxSummary, saveTaxSettings, setTaxTag, taxCsv } from '../domains/taxes/taxes.ts';
import { badRequest } from '../utils/http-errors.ts';
import { dataFor } from '../db/index.ts';

// The tax helper.
export default function taxesRoutes({ db, today }) {
  const router = express.Router();

  const taxYear = (req) => {
    const y = Number(req.query.year || req.params.year || today().slice(0, 4));
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw badRequest('Pick a year');
    return y;
  };
  router.get('/taxes', async (req, res) => res.json(taxSummary(db, taxYear(req), today())));
  router.put('/taxes/:year', async (req, res) => {
    const year = taxYear(req);
    saveTaxSettings(db, year, req.body || {});
    res.json(taxSummary(db, year, today()));
  });
  router.get('/taxes/:year/export.csv', async (req, res) => {
    const year = taxYear(req);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="taxes-${year}.csv"`);
    res.send(taxCsv(taxSummary(db, year, today())));
  });
  // tag: a tax tag id, 'none' (not tax-related), or null (let the app decide).
  router.put('/transactions/:id/tax', async (req, res) => {
    if (!dataFor(db).transactions.read.exists(req.params.id)) {
      return res.status(404).json({ error: 'Not found' });
    }
    setTaxTag(db, req.params.id, req.body?.tag ?? null);
    res.json({ ok: true });
  });

  // Off-server backups: status, and "Back up now".

  return router;
}
